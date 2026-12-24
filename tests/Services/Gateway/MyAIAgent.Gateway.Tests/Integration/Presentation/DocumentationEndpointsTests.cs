/**
 * MyAIAgent | Gateway · Tests
 *
 * Verifies documentation exposure independently from deployed API authorization.
 */

using System.Net;
using System.Text.Json.Nodes;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using MyAIAgent.Gateway.Application;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Gateway.Presentation;

namespace MyAIAgent.Gateway.Tests.Integration.Presentation;

public sealed class DocumentationEndpointsTests
{
    [Theory]
    [InlineData("Development", null, true)]
    [InlineData("Development", "false", false)]
    [InlineData("Production", null, false)]
    [InlineData("Production", "false", false)]
    [InlineData("Production", "true", true)]
    public async Task Documentation_WhenExposureIsConfigured_ShouldRespectSettingAndPreserveApiAuthorization(
        string environment, string? enabled, bool expectedEnabled)
    {
        // Arrange
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = environment,
            ApplicationName = typeof(GatewayEndpoints).Assembly.GetName().Name,
        });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Documentation:Enabled"] = enabled,
            ["Authentication:TenantId"] = "11111111-1111-1111-1111-111111111111",
            ["Authentication:Audience"] = "22222222-2222-2222-2222-222222222222",
        });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddApplication();
        builder.Services.AddGatewayOpenApi();
        builder.Services.AddGatewaySecurity(builder.Configuration, environment == "Development");
        builder.Services.AddSingleton(new Mock<IOrchestratorClient>().Object);
        builder.Services.AddSingleton(new Mock<IOrchestratorStreamClient>().Object);
        builder.Services.AddSingleton(new Mock<IKernelMemoryClient>().Object);
        builder.Services.AddSingleton(new Mock<IMcpServerClient>().Object);
        await using var app = builder.Build();
        if (environment != "Development")
        {
            app.UseAuthentication();
            app.UseAuthorization();
        }
        app.MapDocumentationEndpoints().MapGatewayEndpoints();
        await app.StartAsync();
        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        using var client = new HttpClient { BaseAddress = new Uri(address), Timeout = TimeSpan.FromSeconds(10) };

        try
        {
            // Act
            using var ui = await client.GetAsync("/scalar/kyle-ai-agent");
            using var schema = await client.GetAsync("/openapi/kyle-ai-agent.json");
            using var protectedApi = environment == "Development" ? null : await client.GetAsync("/api/admin/agents");

            // Assert
            var expected = expectedEnabled ? HttpStatusCode.OK : HttpStatusCode.NotFound;
            ui.StatusCode.Should().Be(expected);
            schema.StatusCode.Should().Be(expected);
            if (expectedEnabled)
            {
                ui.Content.Headers.ContentType!.MediaType.Should().Be("text/html");
                var html = await ui.Content.ReadAsStringAsync();
                html.Should().Contain("MyAIAgent Gateway");
                html.Should().Contain("\"persistAuth\":false");
                var document = JsonNode.Parse(await schema.Content.ReadAsStringAsync())!;
                document["info"]!["title"]!.GetValue<string>().Should().Be("MyAIAgent Gateway");
                document["paths"]!["/api/admin/agents"]!["get"]!["security"]![0]!["EntraBearer"].Should().NotBeNull();
            }
            if (protectedApi is not null)
                protectedApi.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        }
        finally
        {
            await app.StopAsync();
        }
    }
}
