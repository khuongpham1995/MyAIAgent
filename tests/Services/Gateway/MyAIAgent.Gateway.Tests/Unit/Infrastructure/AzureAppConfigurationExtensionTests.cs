/**
 * MyAIAgent | Gateway · Tests
 *
 * Verifies AAC opt-in, middleware activation, validation, and local override precedence.
 */

using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Configuration.Memory;
using MyAIAgent.Common.Infrastructure.Extensions;

namespace MyAIAgent.Gateway.Tests.Unit.Infrastructure;

public sealed class AzureAppConfigurationExtensionTests
{
    [Fact]
    public void AddAzureAppConfiguration_WhenDevelopmentEndpointIsAbsent_ShouldAllowMiddleware()
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AppConfiguration:Enabled"] = "true",
        });

        // Act
        builder.AddAzureAppConfiguration();
        using var app = builder.Build();

        var action = () => app.UseAzureAppConfigurationWhenConfigured(app.Configuration);

        // Assert
        action.Should().NotThrow();
    }

    [Fact]
    public void AddAzureAppConfiguration_WhenProductionEndpointIsAbsent_ShouldFail()
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AppConfiguration:Enabled"] = "true",
        });

        // Act
        var action = () => builder.AddAzureAppConfiguration();

        // Assert
        action.Should().Throw<InvalidOperationException>().WithMessage("*AppConfiguration:Endpoint*");
    }

    [Theory]
    [InlineData("http://configuration.azconfig.io")]
    [InlineData("not-an-endpoint")]
    [InlineData("https://user:password@configuration.azconfig.io")]
    public void AddAzureAppConfiguration_WhenEndpointIsInvalid_ShouldFailBeforeConnecting(string endpoint)
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AppConfiguration:Enabled"] = "true",
            ["AppConfiguration:Endpoint"] = endpoint,
        });

        // Act
        var action = () => builder.AddAzureAppConfiguration();

        // Assert
        action.Should().Throw<InvalidOperationException>().WithMessage("*AppConfiguration:Endpoint*");
    }

    [Theory]
    [InlineData(null, "https://configuration.azconfig.io/")]
    [InlineData("false", "https://configuration.azconfig.io/")]
    [InlineData("false", "not-an-endpoint")]
    public void AddAzureAppConfiguration_WhenDisabledInProduction_ShouldPreserveLocalConfigurationAndRegistrations(
        string? enabled, string endpoint)
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["Setting"] = "default-value" });
        var localSettings = new Dictionary<string, string?>
        {
            ["AppConfiguration:Endpoint"] = endpoint,
            ["AppConfiguration:KeyPrefix"] = "Other*",
            ["AzureIdentity:ClientId"] = null,
            ["Setting"] = "local-value",
        };
        if (enabled is not null)
            localSettings["AppConfiguration:Enabled"] = enabled;
        builder.Configuration.AddInMemoryCollection(localSettings);
        var originalSources = builder.Configuration.Sources.ToArray();
        var originalServices = builder.Services.ToArray();

        // Act
        builder.AddAzureAppConfiguration();

        // Assert
        builder.Configuration.Sources.Should().Equal(originalSources);
        builder.Services.Should().Equal(originalServices);
        builder.Configuration["Setting"].Should().Be("local-value");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("false")]
    public async Task UseAzureAppConfigurationWhenConfigured_WhenDisabledWithEndpoint_ShouldExecutePipeline(
        string? enabled)
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.Configuration.Sources.Clear();
        var localSettings = new Dictionary<string, string?>
        {
            ["AppConfiguration:Endpoint"] = "https://configuration.azconfig.io/",
            ["AppConfiguration:KeyPrefix"] = "Other*",
            ["AzureIdentity:ClientId"] = null,
        };
        if (enabled is not null)
            localSettings["AppConfiguration:Enabled"] = enabled;
        builder.Configuration.AddInMemoryCollection(localSettings);
        builder.AddAzureAppConfiguration();
        using var app = builder.Build();
        var pipeline = new ApplicationBuilder(app.Services);
        pipeline.UseAzureAppConfigurationWhenConfigured(app.Configuration);
        pipeline.Run(context =>
        {
            context.Response.StatusCode = StatusCodes.Status204NoContent;
            return Task.CompletedTask;
        });
        var request = pipeline.Build();
        var context = new DefaultHttpContext { RequestServices = app.Services };

        // Act
        await request(context);

        // Assert
        context.Response.StatusCode.Should().Be(StatusCodes.Status204NoContent);
    }

    [Fact]
    public void InsertBeforeLocalOverrides_WhenRemoteSettingsConflict_ShouldPreserveDeploymentSecrets()
    {
        // Arrange
        var folder = Directory.CreateTempSubdirectory("configuration-precedence-");
        var file = Path.Combine(folder.FullName, "appsettings.json");
        File.WriteAllText(file, """{"Model":"default","ApiKey":""}""");
        try
        {
            using var configuration = new ConfigurationManager();
            configuration.AddJsonFile(file);
            configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["ApiKey"] = "deployment-value" });
            var remote = new MemoryConfigurationSource
            {
                InitialData = new Dictionary<string, string?> { ["Model"] = "remote-model", ["ApiKey"] = "remote-value" },
            };

            // Act
            AzureAppConfigurationExtension.InsertBeforeLocalOverrides(configuration, remote);

            // Assert
            configuration["Model"].Should().Be("remote-model");
            configuration["ApiKey"].Should().Be("deployment-value");
        }
        finally
        {
            folder.Delete(true);
        }
    }

    [Theory]
    [InlineData("Other*")]
    [InlineData("Gateway,*:")]
    public void AddAzureAppConfiguration_WhenPrefixContainsFilters_ShouldFailBeforeConnecting(string prefix)
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AppConfiguration:Enabled"] = "true",
            ["AppConfiguration:Endpoint"] = "https://configuration.azconfig.io/",
            ["AppConfiguration:KeyPrefix"] = prefix,
        });

        // Act
        var action = () => builder.AddAzureAppConfiguration();

        // Assert
        action.Should().Throw<InvalidOperationException>().WithMessage("*AppConfiguration:KeyPrefix*");
    }

    [Fact]
    public void AddAzureAppConfiguration_WhenProductionIdentityIsAbsent_ShouldFailBeforeConnecting()
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AppConfiguration:Enabled"] = "true",
            ["AppConfiguration:Endpoint"] = "https://configuration.azconfig.io/",
            ["AzureIdentity:ClientId"] = null,
        });

        // Act
        var action = () => builder.AddAzureAppConfiguration();

        // Assert
        action.Should().Throw<InvalidOperationException>().WithMessage("*AzureIdentity:ClientId*");
    }
}
