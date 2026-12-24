/**
 * MyAIAgent | Host · Tests
 *
 * Verifies that the actual monolith builder exposes the Gateway contract and resolves in-process ports.
 */

using System.Net;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Host;
using MyAIAgent.Host.Adapters;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class HostCompositionTests
{
    [Fact]
    public async Task Build_WhenComposingModules_ShouldExposeOnlyGatewayHealthAndDocumentationRoutesWithoutDuplicates()
    {
        // Arrange
        var builder = CreateBuilder("Development");

        // Act
        await using var app = HostBootstrap.Build(builder);
        var routes = ((IEndpointRouteBuilder)app).DataSources.SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .SelectMany(endpoint => (endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
                .Select(method => (Method: method, Path: "/" + endpoint.RoutePattern.RawText!.TrimStart('/'))))
            .ToList();

        // Assert
        routes.Should().OnlyHaveUniqueItems();
        routes.Should().Contain(route => route.Path == "/api/admin/agents" && route.Method == "GET");
        routes.Should().Contain(route => route.Path == "/sse/chat" && route.Method == "POST");
        routes.Should().Contain(route => route.Path.StartsWith("/health/", StringComparison.Ordinal));
        routes.Should().Contain(route => route.Path.StartsWith("/openapi/", StringComparison.Ordinal));
        routes.Should().Contain(route => route.Path.StartsWith("/scalar/", StringComparison.Ordinal));
        routes.Should().OnlyContain(route => route.Path.StartsWith("/api/", StringComparison.Ordinal)
            || route.Path.StartsWith("/sse/", StringComparison.Ordinal)
            || route.Path.StartsWith("/health/", StringComparison.Ordinal)
            || route.Path.StartsWith("/openapi/", StringComparison.Ordinal)
            || route.Path.StartsWith("/scalar/", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Build_WhenGatewayPortsResolve_ShouldPreferInProcessAdaptersOverHttpClients()
    {
        // Arrange
        var builder = CreateBuilder("Development");

        // Act
        await using var app = HostBootstrap.Build(builder);
        using var scope = app.Services.CreateScope();
        var services = scope.ServiceProvider;

        // Assert
        services.GetRequiredService<IOrchestratorClient>().Should().BeOfType<InProcessOrchestratorClient>();
        services.GetRequiredService<IOrchestratorStreamClient>().Should().BeOfType<InProcessOrchestratorStreamClient>();
        services.GetRequiredService<IKernelMemoryClient>().Should().BeOfType<InProcessKernelMemoryClient>();
        services.GetRequiredService<IMcpServerClient>().Should().BeOfType<InProcessMcpServerClient>();
        services.GetServices<IOrchestratorClient>().Should().ContainSingle();
        services.GetServices<IOrchestratorStreamClient>().Should().ContainSingle();
        services.GetServices<IKernelMemoryClient>().Should().ContainSingle();
        services.GetServices<IMcpServerClient>().Should().ContainSingle();
    }

    [Fact]
    public async Task Build_WhenModuleKeysDiffer_ShouldPreserveTheirOwnConfigurationSections()
    {
        // Arrange
        var builder = CreateBuilder("Development", new Dictionary<string, string?>
        {
            ["Orchestrator:ServiceAuthorization:AccessKey1"] = "orchestrator-only",
            ["McpServer:ServiceAuthorization:AccessKey1"] = "mcp-only",
        });

        // Act
        await using var app = HostBootstrap.Build(builder);
        var configuration = app.Services.GetRequiredService<IConfiguration>();

        // Assert
        configuration["Orchestrator:ServiceAuthorization:AccessKey1"].Should().Be("orchestrator-only");
        configuration["McpServer:ServiceAuthorization:AccessKey1"].Should().Be("mcp-only");
        configuration.GetSection("Orchestrator")["ServiceAuthorization:AccessKey1"]
            .Should().NotBe(configuration.GetSection("McpServer")["ServiceAuthorization:AccessKey1"]);
    }

    [Fact]
    public async Task AdminRoute_WhenAnonymousInProduction_ShouldReturnUnauthorized()
    {
        // Arrange
        var builder = CreateBuilder("Production");
        // Queue consumers need real Azure credentials; this test only exercises request authorization.
        foreach (var handler in builder.Services.Where(descriptor => descriptor.ServiceType == typeof(IHostedService)
                     && (descriptor.ImplementationType ?? descriptor.ImplementationFactory?.Method.DeclaringType)?.Namespace
                         ?.StartsWith("Microsoft.KernelMemory", StringComparison.Ordinal) == true).ToList())
            builder.Services.Remove(handler);
        await using var app = HostBootstrap.Build(builder);
        await app.StartAsync();
        try
        {
            using var client = CreateClient(app);

            // Act
            using var response = await client.GetAsync("/api/admin/agents");

            // Assert
            response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public async Task ModuleRoutes_WhenRequested_ShouldRemainUnreachable()
    {
        // Arrange
        await using var app = HostBootstrap.Build(CreateBuilder("Development"));
        await app.StartAsync();
        try
        {
            using var client = CreateClient(app);
            var paths = new[] { "/upload", "/ask", "/search", "/api/agents", "/mcp", "/" };

            // Act
            var statuses = new List<HttpStatusCode>();
            foreach (var path in paths)
            {
                using var response = await client.GetAsync(path);
                statuses.Add(response.StatusCode);
            }

            // Assert
            statuses.Should().OnlyContain(status => status == HttpStatusCode.NotFound);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    [Fact]
    public async Task OpenApi_WhenServedByHost_ShouldEqualPinnedGatewaySdkFileByteForByte()
    {
        // Arrange
        var expected = await File.ReadAllBytesAsync(Path.Combine(RepositoryRoot(), "src", "Services", "Gateway",
            "MyAIAgent.Gateway.Client", "OpenApi", "openapi.json"));
        await using var app = HostBootstrap.Build(CreateBuilder("Development"));
        await app.StartAsync();
        try
        {
            using var client = CreateClient(app);

            // Act
            using var response = await client.GetAsync("/openapi/kyle-ai-agent.json");
            var actual = await response.Content.ReadAsByteArrayAsync();

            // Assert
            response.StatusCode.Should().Be(HttpStatusCode.OK);
            actual.Should().Equal(expected);
        }
        finally
        {
            await app.StopAsync();
        }
    }

    internal static WebApplicationBuilder CreateBuilder(string environment, Dictionary<string, string?>? overrides = null)
    {
        var options = new WebApplicationOptions
        {
            EnvironmentName = environment,
            ApplicationName = typeof(HostBootstrap).Assembly.GetName().Name,
            ContentRootPath = Path.Combine(RepositoryRoot(), "src", "Host", "MyAIAgent.Host"),
        };
        var builder = HostBootstrap.CreateBuilder(options, configuration =>
        {
            var settings = new Dictionary<string, string?>
            {
                ["AppConfiguration:Enabled"] = "false",
                ["AzureIdentity:ClientId"] = "33333333-3333-3333-3333-333333333333",
                ["Orchestrator:CosmosDb:Endpoint"] = "https://cosmos.invalid/",
                ["KernelMemory:CosmosDb:Endpoint"] = "https://cosmos.invalid/",
                ["Orchestrator:AiProvider:Type"] = "OpenAI",
                ["Orchestrator:OpenAI:ApiKey"] = "offline-test-key",
                ["KernelMemory:KernelMemory:Services:AzureOpenAIText:Endpoint"] = "https://openai.invalid/",
                ["KernelMemory:KernelMemory:Services:AzureOpenAIText:APIKey"] = "offline-test-key",
                ["KernelMemory:KernelMemory:Services:AzureOpenAIEmbedding:Endpoint"] = "https://openai.invalid/",
                ["KernelMemory:KernelMemory:Services:AzureOpenAIEmbedding:APIKey"] = "offline-test-key",
                ["KernelMemory:KernelMemory:Services:AzureAISearch:Endpoint"] = "https://search.invalid/",
                ["KernelMemory:KernelMemory:Services:AzureAISearch:APIKey"] = "offline-test-key",
                ["Gateway:Authentication:TenantId"] = "11111111-1111-1111-1111-111111111111",
                ["Gateway:Authentication:Audience"] = "22222222-2222-2222-2222-222222222222",
                ["Gateway:Documentation:Enabled"] = "true",
                // KernelMemory rejects a persistent vector store with volatile documents; disk keeps the offline fixture valid.
                ["KernelMemory:KernelMemory:Services:SimpleFileStorage:StorageType"] = "Disk",
                ["KernelMemory:KernelMemory:Services:SimpleFileStorage:Directory"] =
                    Path.Combine(Path.GetTempPath(), "myaiagent-host-tests-documents"),
                ["KernelMemory:KernelMemory:Service:RunHandlers"] = "false",
                ["KernelMemory:KernelMemory:DataIngestion:OrchestrationType"] = "InProcess",
                ["Orchestrator:ServiceAuthorization:Enabled"] = "false",
                ["McpServer:ServiceAuthorization:Enabled"] = "false",
            };
            if (environment == "Production")
            {
                // Production requires an HTTPS MCP origin; the in-process transport trusts it as an alias.
                settings["Orchestrator:McpServer:BaseUrl"] = "https://mcp.example.com";
                settings["Orchestrator:McpServer:AccessKey"] = "offline-test-key";
                settings["KernelMemory:KernelMemory:DocumentStorageType"] = "AzureBlobs";
                settings["KernelMemory:KernelMemory:DataIngestion:OrchestrationType"] = "Distributed";
                settings["KernelMemory:KernelMemory:Service:RunHandlers"] = "true";
                settings["KernelMemory:KernelMemory:Services:AzureQueues:Account"] = "offlinehosttest";
                settings["KernelMemory:KernelMemory:Services:AzureQueues:QueuePrefix"] = "offline-test-";
                settings["KernelMemory:KernelMemory:Services:AzureQueues:Auth"] = "AzureIdentity";
                settings["KernelMemory:KernelMemory:Services:AzureBlobs:Account"] = "offlinehosttest";
                settings["KernelMemory:KernelMemory:Services:AzureBlobs:Auth"] = "AzureIdentity";
            }
            if (overrides is not null)
                foreach (var setting in overrides)
                    settings[setting.Key] = setting.Value;
            configuration.AddInMemoryCollection(settings);
        });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        return builder;
    }

    private static HttpClient CreateClient(WebApplication app)
    {
        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!
            .Addresses.Single();
        return new HttpClient { BaseAddress = new Uri(address), Timeout = TimeSpan.FromSeconds(10) };
    }

    private static string RepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "package.json")))
            directory = directory.Parent;
        return directory?.FullName ?? throw new InvalidOperationException("Repository root not found.");
    }
}
