/**
 * MyAIAgent | Host · MCP
 *
 * Creates isolated duplex MCP sessions and recognizes only explicitly configured local aliases.
 */

using Microsoft.Extensions.Options;
using ModelContextProtocol.Client;
using ModelContextProtocol.Server;
using MyAIAgent.Common.Domain.Abstractions;
using MyAIAgent.Orchestrator.Infrastructure.Helpers;

namespace MyAIAgent.Host.Mcp;

public sealed class InProcessMcpClientFactory(
    IServiceScopeFactory scopes, IOptions<McpServerOptions> options, IConfiguration configuration,
    ILoggerFactory loggerFactory) : IInProcessMcpClientFactory, ISingleton
{
    public bool IsTrustedEndpoint(Uri endpoint)
    {
        if (!endpoint.IsAbsoluteUri || !string.IsNullOrEmpty(endpoint.UserInfo)
            || !string.IsNullOrEmpty(endpoint.Query) || !string.IsNullOrEmpty(endpoint.Fragment)
            || endpoint.AbsolutePath is not ("/" or "/mcp" or "/mcp/")) return false;
        var aliases = configuration.GetSection("Host:Mcp:TrustedAliases").Get<string[]>() ?? [];
        var configured = configuration["Orchestrator:McpServer:BaseUrl"];
        return aliases.Append(configured).Any(value => Uri.TryCreate(value, UriKind.Absolute, out var alias)
            && alias.Scheme == endpoint.Scheme && alias.IdnHost == endpoint.IdnHost && alias.Port == endpoint.Port);
    }

    public async Task<IInProcessMcpSession> ConnectAsync(CancellationToken cancellationToken)
    {
        var session = new InProcessMcpSession(scopes.CreateAsyncScope(), options.Value, loggerFactory, cancellationToken);
        try
        {
            await session.StartAsync(cancellationToken);
            return session;
        }
        catch
        {
            // Failed handshakes must release their scope and pipes before preserving the original exception.
            await session.DisposeAsync();
            throw;
        }
    }
}
