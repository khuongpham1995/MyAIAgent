/**
 * MyAIAgent | Orchestrator · Application
 *
 * Registers Orchestrator application services, MediatR dispatch, and validation, including compiled application mappings.
 */

using FluentValidation;
using Mapster;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using MyAIAgent.Common.Application.Behaviors;
using MyAIAgent.Common.Application.Extensions;

namespace MyAIAgent.Orchestrator.Application;

public static class IoCExtension
{
    public static void AddApplicationModule(this IServiceCollection services)
    {
        var assembly = typeof(IoCExtension).Assembly;
        services
            .AddTransientAsMatchingInterfaces(assembly)
            .AddScopedAsMatchingInterfaces(assembly)
            .AddSingletonAsMatchingInterfaces(assembly);
        services.AddValidatorsFromAssembly(assembly, includeInternalTypes: true);
    }

    public static void AddApplication(this IServiceCollection services)
    {
        var assembly = typeof(IoCExtension).Assembly;
        var mapsterConfig = new TypeAdapterConfig();
        mapsterConfig.Scan(assembly);
        mapsterConfig.Compile();
        services.AddSingleton(mapsterConfig);
        services.AddMapster();

        services
            .AddTransientAsMatchingInterfaces(assembly)
            .AddScopedAsMatchingInterfaces(assembly)
            .AddSingletonAsMatchingInterfaces(assembly);

        services.AddMediatR(cfg =>
            {
                cfg.RegisterServicesFromAssemblies(assembly);
            })
            .AddTransient(typeof(IPipelineBehavior<,>), typeof(ValidationBehavior<,>))
            .AddTransient(typeof(IStreamPipelineBehavior<,>), typeof(StreamValidationBehavior<,>))
            .AddValidatorsFromAssembly(assembly, includeInternalTypes: true);
    }
}
