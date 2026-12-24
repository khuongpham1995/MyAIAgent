/**
 * MyAIAgent | Orchestrator · Infrastructure
 *
 * Resolves trusted MCP endpoints to an in-process session owned by the host.
 */

namespace MyAIAgent.Orchestrator.Infrastructure.Helpers;

public interface IInProcessMcpClientFactory
{
    bool IsTrustedEndpoint(Uri endpoint);

    Task<IInProcessMcpSession> ConnectAsync(CancellationToken cancellationToken);
}
