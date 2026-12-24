/**
 * MyAIAgent | Orchestrator · Infrastructure
 *
 * Owns the lifetime of an in-process MCP client and its server transport.
 */

using ModelContextProtocol.Client;

namespace MyAIAgent.Orchestrator.Infrastructure.Helpers;

public interface IInProcessMcpSession : IAsyncDisposable
{
    McpClient Client { get; }
}
