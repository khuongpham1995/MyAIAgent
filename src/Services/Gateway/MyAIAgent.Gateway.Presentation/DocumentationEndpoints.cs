/**
 * MyAIAgent | Gateway · Presentation
 *
 * Maps opt-in OpenAPI and Scalar documentation without changing API authorization.
 */

using Scalar.AspNetCore;

namespace MyAIAgent.Gateway.Presentation;

public static class DocumentationEndpoints
{
    public static IEndpointRouteBuilder MapDocumentationEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var environment = endpoints.ServiceProvider.GetRequiredService<IHostEnvironment>();
        var configuration = endpoints.ServiceProvider.GetRequiredService<IConfiguration>();
        if (configuration.GetValue<bool?>("Documentation:Enabled") ?? environment.IsDevelopment())
        {
            endpoints.MapOpenApi();
            endpoints.MapScalarApiReference(options =>
            {
                options.Title = "MyAIAgent Gateway";
                options.AddDocument("kyle-ai-agent", isDefault: true);
                options.AddPreferredSecuritySchemes(["EntraBearer"]);
                options.PersistentAuthentication = false;
                options.WithDefaultHttpClient(ScalarTarget.CSharp, ScalarClient.HttpClient);
            });
        }

        return endpoints;
    }
}
