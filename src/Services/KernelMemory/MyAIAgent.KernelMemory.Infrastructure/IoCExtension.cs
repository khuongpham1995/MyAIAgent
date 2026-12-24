/**
 * MyAIAgent | KernelMemory · Infrastructure
 *
 * Registers KernelMemory infrastructure services and its identity-authenticated Cosmos context.
 */

using MyAIAgent.Common.Infrastructure.Configuration;
using Azure.Core;
using Microsoft.KernelMemory;
using Microsoft.KernelMemory.Configuration;
using Microsoft.KernelMemory.Handlers;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MyAIAgent.Common.Application.Extensions;
using MyAIAgent.Common.Infrastructure.Extensions;
using MyAIAgent.KernelMemory.Infrastructure.Models;
using MyAIAgent.KernelMemory.Infrastructure.Data;
using MyAIAgent.KernelMemory.Infrastructure.Extensions;

namespace MyAIAgent.KernelMemory.Infrastructure;

public static class IoCExtension
{
    public static void AddMemoryModule(this IServiceCollection services, IConfiguration configuration,
        bool isDevelopment, TokenCredential rootCredential)
    {
        var config = configuration.GetSection("KernelMemory").Get<KernelMemoryConfig>()
            ?? throw new InvalidOperationException("KernelMemory configuration section is missing.");
        var distributed = string.Equals(config.DataIngestion.OrchestrationType,
            KernelMemoryConfig.OrchestrationTypeDistributed, StringComparison.OrdinalIgnoreCase);
        if (!isDevelopment && !string.Equals(config.DocumentStorageType,
                KernelMemoryProviderExtension.AzureBlobs, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("KernelMemory:DocumentStorageType must be AzureBlobs in production.");
        if (!isDevelopment && !distributed)
            throw new InvalidOperationException("KernelMemory:DataIngestion:OrchestrationType must be Distributed outside Development.");
        if (!isDevelopment && !config.Service.RunHandlers)
            throw new InvalidOperationException("KernelMemory:Service:RunHandlers must be true outside Development.");

        if (distributed)
            config.Service.Handlers = BuildDefaultHandlerConfig();

        // SDK registration builds the memory client against the host service collection.
        // Hosted handlers are added only for Distributed mode; no module HTTP routes are mapped.
        services.AddKernelMemory(memoryBuilder =>
        {
            if (distributed) memoryBuilder.WithoutDefaultHandlers();
            memoryBuilder.AddConfiguredProviders(configuration, config, rootCredential);
            if (distributed)
                KernelMemoryPipelineExtension.AddHandlersAsHostedServices(config, memoryBuilder, services);
        });
    }

    public static void AddInfrastructureModule(this IServiceCollection services, IConfiguration configuration,
        bool isDevelopment, TokenCredential? rootCredential = null)
    {
        services
            .AddTransientAsMatchingInterfaces(typeof(IoCExtension).Assembly)
            .AddScopedAsMatchingInterfaces(typeof(IoCExtension).Assembly)
            .AddSingletonAsMatchingInterfaces(typeof(IoCExtension).Assembly);

        services.AddCosmosDb<KernelMemoryDbContext>(configuration, isDevelopment, rootCredential);
        services.Configure<KernelMemoryServiceModel>(configuration.GetSection("KernelMemory:Service"));
    }

    public static void AddInfrastructure(this IServiceCollection services, IConfiguration configuration, bool isDevelopment)
    {
        services
            .AddTransientAsMatchingInterfaces(typeof(IoCExtension).Assembly)
            .AddScopedAsMatchingInterfaces(typeof(IoCExtension).Assembly)
            .AddSingletonAsMatchingInterfaces(typeof(IoCExtension).Assembly);

        services.AddCosmosDb<KernelMemoryDbContext>(configuration, isDevelopment);

        services.Configure<KernelMemoryServiceModel>(
            configuration.GetSection("KernelMemory:Service"));

        services.Configure<ServiceAuthorizationModel>(
            configuration.GetSection("KernelMemory:ServiceAuthorization"));

        var maxUploadMb = configuration.GetValue<double?>("KernelMemory:Service:MaxUploadSizeMb");
        if (!maxUploadMb.HasValue) return;
        var maxBytes = (long)(maxUploadMb.Value * 1024 * 1024);
        services.Configure<KestrelServerOptions>(x => { x.Limits.MaxRequestBodySize = maxBytes; });
        services.Configure<FormOptions>(x =>
        {
            x.MultipartBodyLengthLimit = maxBytes;
            x.ValueLengthLimit = int.MaxValue;
        });
    }

    private static Dictionary<string, HandlerConfig> BuildDefaultHandlerConfig()
    {
        var handlerTypes = new Dictionary<string, Type>(StringComparer.Ordinal)
        {
            ["extract"] = typeof(TextExtractionHandler),
            ["partition"] = typeof(TextPartitioningHandler),
            ["summarize"] = typeof(SummarizationHandler),
            ["gen-embeddings"] = typeof(GenerateEmbeddingsHandler),
            ["save-records"] = typeof(SaveRecordsHandler),
            ["private-delete-document"] = typeof(DeleteDocumentHandler),
            ["private-delete-index"] = typeof(DeleteIndexHandler),
            ["delete-generated-files"] = typeof(DeleteGeneratedFilesHandler),
            ["gen-embeddings-parallel"] = typeof(GenerateEmbeddingsParallelHandler),
            ["summarize-parallel"] = typeof(SummarizationParallelHandler)
        };
        return KernelMemoryQueueCatalog.StepNames.ToDictionary(
            name => name.Replace('-', '_'),
            name =>
            {
                var type = handlerTypes[name];
                return new HandlerConfig(type.Assembly.GetName().Name + ".dll", type.FullName!);
            }, StringComparer.Ordinal);
    }
}
