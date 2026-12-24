/**
 * MyAIAgent | Host · Adapters
 *
 * Discovers the actual MCP tools over a local protocol session without exposing an HTTP endpoint.
 */

using MyAIAgent.Common.Application.Models;
using MyAIAgent.Common.Domain.Abstractions;
using MyAIAgent.Gateway.Application.Admin;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Gateway.Domain.Constants;
using MyAIAgent.Orchestrator.Infrastructure.Helpers;

namespace MyAIAgent.Host.Adapters;

public sealed class InProcessMcpServerClient(IInProcessMcpClientFactory factory, ILogger<InProcessMcpServerClient> logger)
    : IMcpServerClient, IScoped
{
    public async Task<ResponseModel<IReadOnlyList<ToolInfo>>> ListToolsAsync(CancellationToken cancellationToken)
    {
        using var timeout = AdapterTimeouts.Create(cancellationToken, AdapterTimeouts.ToolDiscovery);
        try
        {
            await using var session = await factory.ConnectAsync(timeout.Token);
            var tools = await session.Client.ListToolsAsync(cancellationToken: timeout.Token);
            return ResponseModel<IReadOnlyList<ToolInfo>>.Succeed(tools.Select(tool =>
                new ToolInfo(tool.Name, tool.Description ?? string.Empty)).ToArray());
        }
        catch (Exception ex) when (AdapterFailures.IsFailure(ex, cancellationToken))
        {
            logger.LogError(ex, "In-process MCP discovery failed");
            return ResponseModel<IReadOnlyList<ToolInfo>>.Fail(message: GatewayConstant.Errors.ToolListFailed);
        }
    }
}
