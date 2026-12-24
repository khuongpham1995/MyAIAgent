/**
 * MyAIAgent | Host · MCP
 *
 * Owns both ends of a duplex protocol session and the tool invocation scope for its entire lifetime.
 */

using System.IO.Pipelines;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;
using MyAIAgent.Orchestrator.Infrastructure.Helpers;

namespace MyAIAgent.Host.Mcp;

internal sealed class InProcessMcpSession : IInProcessMcpSession
{
    private readonly AsyncServiceScope _scope;
    private readonly CancellationTokenSource _lifetime;
    private readonly Stream[] _streams;
    private readonly ModelContextProtocol.Server.McpServer _server;
    private readonly ILoggerFactory _loggerFactory;
    private Task? _run;
    private McpClient? _client;
    private int _disposed;

    internal InProcessMcpSession(AsyncServiceScope scope, McpServerOptions options, ILoggerFactory loggerFactory,
        CancellationToken cancellationToken)
    {
        _scope = scope;
        _loggerFactory = loggerFactory;
        _lifetime = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var toServer = new Pipe();
        var fromServer = new Pipe();
        _streams = [toServer.Reader.AsStream(), fromServer.Writer.AsStream(),
            toServer.Writer.AsStream(), fromServer.Reader.AsStream()];
        var transport = new StreamServerTransport(_streams[0], _streams[1], "InProcess", loggerFactory);
        _server = ModelContextProtocol.Server.McpServer.Create(transport, options, loggerFactory, scope.ServiceProvider);
    }

    public McpClient Client => _client ?? throw new InvalidOperationException("The MCP session has not initialized.");

    internal async Task StartAsync(CancellationToken cancellationToken)
    {
        _run = _server.RunAsync(_lifetime.Token);
        _client = await McpClient.CreateAsync(new StreamClientTransport(_streams[2], _streams[3], _loggerFactory),
            loggerFactory: _loggerFactory, cancellationToken: cancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0) return;
        await _lifetime.CancelAsync();
        try
        {
            if (_client is not null) await _client.DisposeAsync();
            await _server.DisposeAsync();
            if (_run is not null)
            {
                try { await _run; }
                catch (OperationCanceledException) when (_lifetime.IsCancellationRequested) { }
                catch (IOException) when (_lifetime.IsCancellationRequested) { }
            }
        }
        finally
        {
            foreach (var stream in _streams) await stream.DisposeAsync();
            await _scope.DisposeAsync();
            _lifetime.Dispose();
        }
    }
}
