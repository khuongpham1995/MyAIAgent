/**
 * MyAIAgent | KernelMemory · Infrastructure
 *
 * Namespaces KernelMemory's Azure queues so staging and production cannot consume each other's messages.
 */

using Microsoft.KernelMemory.Pipeline;
using Microsoft.KernelMemory.Pipeline.Queue;

namespace MyAIAgent.KernelMemory.Infrastructure.Extensions;

internal sealed class PrefixedQueue(IQueue inner, string prefix) : IQueue
{
    public async Task<IQueue> ConnectToQueueAsync(string queueName, QueueOptions options,
        CancellationToken cancellationToken = default)
    {
        var connected = await inner.ConnectToQueueAsync(prefix + queueName, options, cancellationToken);
        return new PrefixedQueue(connected, prefix);
    }

    public Task EnqueueAsync(string message, CancellationToken cancellationToken = default) =>
        inner.EnqueueAsync(message, cancellationToken);

    public void OnDequeue(Func<string, Task<ReturnType>> processMessageAction) =>
        inner.OnDequeue(processMessageAction);

    public void Dispose() => inner.Dispose();
}
