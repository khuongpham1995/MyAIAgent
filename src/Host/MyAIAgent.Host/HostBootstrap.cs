/**
 * MyAIAgent | Host · Composition
 *
 * Composes isolated modules behind the existing Gateway edge with one dispatcher and mapping configuration.
 */

using Mapster;
using MediatR;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.KernelMemory.Diagnostics;
using MyAIAgent.Common.Application.Behaviors;
using MyAIAgent.Common.Application.Extensions;
using MyAIAgent.Common.Infrastructure.Configuration;
using MyAIAgent.Common.Infrastructure.Extensions;
using MyAIAgent.Gateway.Presentation;
using MyAIAgent.Gateway.Presentation.PublicApi;
using MyAIAgent.Host.Mcp;
using MyAIAgent.McpServer.Presentation.McpTools;
using Scalar.AspNetCore;
using GatewayApplication = MyAIAgent.Gateway.Application.IoCExtension;
using GatewayInfrastructure = MyAIAgent.Gateway.Infrastructure.IoCExtension;
using OrchestratorApplication = MyAIAgent.Orchestrator.Application.IoCExtension;
using OrchestratorInfrastructure = MyAIAgent.Orchestrator.Infrastructure.IoCExtension;
using MemoryApplication = MyAIAgent.KernelMemory.Application.IoCExtension;
using MemoryInfrastructure = MyAIAgent.KernelMemory.Infrastructure.IoCExtension;
using McpApplication = MyAIAgent.McpServer.Application.IoCExtension;
using McpInfrastructure = MyAIAgent.McpServer.Infrastructure.IoCExtension;

namespace MyAIAgent.Host;

public static class HostBootstrap
{
    public const long MaximumUploadBytes = 30_000_000;

    public static WebApplicationBuilder CreateBuilder(WebApplicationOptions options,
        Action<ConfigurationManager>? configure = null)
    {
        // The standalone KernelMemory host disabled sensitive-data logging explicitly; keep that guarantee.
        SensitiveDataLogger.Enabled = false;
        var builder = WebApplication.CreateBuilder(options);
        configure?.Invoke(builder.Configuration);
        builder.AddAzureAppConfigurationForHost();
        var services = builder.Services;
        var configuration = builder.Configuration;
        var development = builder.Environment.IsDevelopment();
        var credential = AzureCredentialFactory.Create(configuration, development);
        var gateway = configuration.GetSection("Gateway");

        GatewayApplication.AddApplicationModule(services);
        OrchestratorApplication.AddApplicationModule(services);
        MemoryApplication.AddApplicationModule(services);
        McpApplication.AddApplicationModule(services);
        var assemblies = new[] { typeof(GatewayApplication).Assembly, typeof(OrchestratorApplication).Assembly,
            typeof(MemoryApplication).Assembly, typeof(McpApplication).Assembly, typeof(HostBootstrap).Assembly };
        var mapping = new TypeAdapterConfig();
        mapping.Scan(assemblies);
        mapping.Compile();
        // These framework registrations own a single shared dispatcher and mapping configuration.
        services.AddSingleton(mapping);
        services.AddMapster();
        services.AddMediatR(options => options.RegisterServicesFromAssemblies(assemblies));
        services.AddTransient(typeof(IPipelineBehavior<,>), typeof(ValidationBehavior<,>));
        services.AddTransient(typeof(IStreamPipelineBehavior<,>), typeof(StreamValidationBehavior<,>));
        services.AddScopedAsMatchingInterfaces(typeof(HostBootstrap).Assembly)
            .AddSingletonAsMatchingInterfaces(typeof(HostBootstrap).Assembly);

        GatewayInfrastructure.AddInfrastructureModule(services);
        OrchestratorInfrastructure.AddInfrastructureModule(services, configuration.GetSection("Orchestrator"), development, credential);
        MemoryInfrastructure.AddInfrastructureModule(services, configuration.GetSection("KernelMemory"), development, credential);
        McpInfrastructure.AddInfrastructureModule(services, configuration.GetSection("McpServer"));
        MemoryInfrastructure.AddMemoryModule(services, configuration.GetSection("KernelMemory"), development, credential);
        services.AddOptions<ServiceAuthorizationModel>().Bind(configuration.GetSection("ServiceAuthorization"));
        services.AddGlobalExceptionHandling();
        services.AddSingleton(TimeProvider.System);
        services.AddGatewaySecurity(gateway, development);
        var publicChat = PublicChatSettings.FromConfiguration(gateway, development);
        if (publicChat is not null) services.AddPublicChat(publicChat, development);
        services.AddMcpServer().WithToolsFromAssembly(typeof(WebSearchTool).Assembly);
        services.Configure<KestrelServerOptions>(options => options.Limits.MaxRequestBodySize = MaximumUploadBytes);
        services.Configure<FormOptions>(options => options.MultipartBodyLengthLimit = MaximumUploadBytes);
        return builder;
    }

    public static WebApplication Build(WebApplicationBuilder builder)
    {
        var app = builder.Build();
        app.UseExceptionHandler();
        app.UseAzureAppConfigurationWhenConfigured(app.Configuration);
        var gateway = app.Configuration.GetSection("Gateway");
        var publicChat = PublicChatSettings.FromConfiguration(gateway, app.Environment.IsDevelopment());
        if (publicChat is not null)
        {
            app.UsePublicChat(publicChat);
            app.UseAuthorization();
        }
        else if (!app.Environment.IsDevelopment())
        {
            app.UseAuthentication();
            app.UseAuthorization();
        }
        if (gateway.GetValue<bool?>("Documentation:Enabled") ?? app.Environment.IsDevelopment())
        {
            app.MapGet("/openapi/kyle-ai-agent.json", () =>
            {
                using var stream = typeof(HostBootstrap).Assembly.GetManifestResourceStream("MyAIAgent.Host.OpenApi.json")!;
                using var buffer = new MemoryStream();
                stream.CopyTo(buffer);
                return Results.Bytes(buffer.ToArray(), "application/json");
            }).ExcludeFromDescription();
            app.MapScalarApiReference(options =>
            {
                options.Title = "MyAIAgent Gateway";
                options.AddDocument("kyle-ai-agent", isDefault: true);
                options.AddPreferredSecuritySchemes(["EntraBearer"]);
                options.PersistentAuthentication = false;
                options.WithDefaultHttpClient(ScalarTarget.CSharp, ScalarClient.HttpClient);
            });
        }
        app.MapGatewayEndpoints(publicChat);
        return app;
    }
}
