/**
 * MyAIAgent | Host · Adapters
 *
 * Restores the per-operation limits the Gateway HTTP clients applied before the services shared a process.
 */

namespace MyAIAgent.Host.Adapters;

internal static class AdapterTimeouts
{
    internal static readonly TimeSpan Request = TimeSpan.FromSeconds(30);
    internal static readonly TimeSpan Stream = TimeSpan.FromSeconds(120);
    internal static readonly TimeSpan Upload = TimeSpan.FromSeconds(120);
    internal static readonly TimeSpan ToolDiscovery = TimeSpan.FromSeconds(10);

    internal static CancellationTokenSource Create(CancellationToken cancellationToken, TimeSpan timeout)
    {
        var source = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        source.CancelAfter(timeout);
        return source;
    }
}
