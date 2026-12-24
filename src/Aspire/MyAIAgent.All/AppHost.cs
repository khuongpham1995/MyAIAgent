/**
 * MyAIAgent | Aspire · AppHost
 *
 * Runs the modular Host by default, with an optional standalone service topology for local diagnosis.
 */

var builder = DistributedApplication.CreateBuilder(args);

if (bool.TryParse(builder.Configuration["UseStandaloneServices"], out var useStandaloneServices) && useStandaloneServices)
{
    var mcpServer = builder.AddProject<Projects.MyAIAgent_McpServer_Presentation>("mcp-server")
        .WithExternalHttpEndpoints();

    var kernelMemory = builder.AddProject<Projects.MyAIAgent_KernelMemory_Presentation>("kernel-memory")
        .WithExternalHttpEndpoints();

    var orchestrator = builder.AddProject<Projects.MyAIAgent_Orchestrator_Presentation>("orchestrator")
        .WithExternalHttpEndpoints()
        .WithReference(mcpServer)
        .WithReference(kernelMemory);

    builder.AddProject<Projects.MyAIAgent_Gateway_Presentation>("gateway")
        .WithExternalHttpEndpoints()
        .WithReference(orchestrator)
        .WithReference(kernelMemory)
        .WithReference(mcpServer);
}
else
{
    builder.AddProject<Projects.MyAIAgent_Host>("myaiagent")
        .WithExternalHttpEndpoints();
}

builder.Build().Run();
