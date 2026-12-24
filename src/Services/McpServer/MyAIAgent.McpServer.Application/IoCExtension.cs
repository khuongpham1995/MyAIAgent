/**
 * MyAIAgent | McpServer · Application
 *
 * Registers McpServer application services, MediatR dispatch, and validation.
 */

using System.Reflection;
using FluentValidation;
using MediatR;
using Microsoft.Extensions.DependencyInjection;
using MyAIAgent.Common.Application.Behaviors;
using MyAIAgent.Common.Application.Extensions;

namespace MyAIAgent.McpServer.Application;

public static class IoCExtension
{
    public static void AddApplicationModule(this IServiceCollection services)
    {
        var assembly = typeof(IoCExtension).Assembly;
        services.AddTransientAsMatchingInterfaces(assembly)
            .AddScopedAsMatchingInterfaces(assembly)
            .AddSingletonAsMatchingInterfaces(assembly)
            .AddValidatorsFromAssembly(assembly, includeInternalTypes: true);
    }

    public static void AddApplication(this IServiceCollection services)
    {
        services
            .AddTransientAsMatchingInterfaces(Assembly.GetExecutingAssembly())
            .AddScopedAsMatchingInterfaces(Assembly.GetExecutingAssembly())
            .AddSingletonAsMatchingInterfaces(Assembly.GetExecutingAssembly());

        services.AddMediatR(cfg =>
            {
                cfg.RegisterServicesFromAssemblies(Assembly.GetExecutingAssembly());
            })
            .AddTransient(typeof(IPipelineBehavior<,>), typeof(ValidationBehavior<,>))
            .AddValidatorsFromAssembly(Assembly.GetExecutingAssembly(), includeInternalTypes: true);
    }
}
