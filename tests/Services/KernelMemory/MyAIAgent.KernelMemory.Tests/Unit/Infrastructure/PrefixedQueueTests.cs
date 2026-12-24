/**
 * MyAIAgent | KernelMemory · Tests
 *
 * Verifies that the queue wrapper namespaces every connected queue and preserves the wrapped behavior.
 */

using FluentAssertions;
using Microsoft.KernelMemory.Pipeline.Queue;
using Moq;

namespace MyAIAgent.KernelMemory.Tests.Unit.Infrastructure;

public sealed class PrefixedQueueTests
{
    private const string Prefix = "env-";

    [Theory]
    [InlineData("extract")]
    [InlineData("extract-poison")]
    public async Task ConnectToQueueAsync_WhenConnecting_ShouldPrefixTheNameIncludingPoisonQueues(string queueName)
    {
        // Arrange
        var options = new QueueOptions();
        using var cancellation = new CancellationTokenSource();
        var connected = new Mock<IQueue>();
        var inner = new Mock<IQueue>();
        inner.Setup(value => value.ConnectToQueueAsync(Prefix + queueName, options, cancellation.Token))
            .ReturnsAsync(connected.Object);
        using var queue = Create(inner.Object);

        // Act
        using var result = await queue.ConnectToQueueAsync(queueName, options, cancellation.Token);

        // Assert
        inner.Verify(value => value.ConnectToQueueAsync(Prefix + queueName, options, cancellation.Token), Times.Once);
        result.Should().NotBeSameAs(connected.Object);
        result.GetType().Name.Should().Be("PrefixedQueue");
    }

    [Fact]
    public async Task ConnectToQueueAsync_WhenResultIsConnectedAgain_ShouldKeepPrefixingAtEveryLevel()
    {
        // Arrange
        var options = new QueueOptions();
        var second = new Mock<IQueue>();
        var first = new Mock<IQueue>();
        first.Setup(value => value.ConnectToQueueAsync(Prefix + "save_records", options, It.IsAny<CancellationToken>()))
            .ReturnsAsync(second.Object);
        var inner = new Mock<IQueue>();
        inner.Setup(value => value.ConnectToQueueAsync(Prefix + "partition", options, It.IsAny<CancellationToken>()))
            .ReturnsAsync(first.Object);
        using var queue = Create(inner.Object);

        // Act
        using var wrapped = await queue.ConnectToQueueAsync("partition", options);
        using var again = await wrapped.ConnectToQueueAsync("save_records", options);

        // Assert
        first.Verify(value => value.ConnectToQueueAsync(Prefix + "save_records", options, It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task EnqueueAsync_WhenCalled_ShouldDelegateTheUnchangedMessage()
    {
        // Arrange
        var inner = new Mock<IQueue>();
        using var queue = Create(inner.Object);

        // Act
        await queue.EnqueueAsync("payload", CancellationToken.None);

        // Assert
        inner.Verify(value => value.EnqueueAsync("payload", CancellationToken.None), Times.Once);
    }

    [Fact]
    public void Dispose_WhenCalled_ShouldDisposeTheWrappedQueue()
    {
        // Arrange
        var inner = new Mock<IQueue>();
        var queue = Create(inner.Object);

        // Act
        queue.Dispose();

        // Assert
        inner.Verify(value => value.Dispose(), Times.Once);
    }

    // The wrapper is internal to the Infrastructure assembly and exposes no test seam.
    private static IQueue Create(IQueue inner)
    {
        var type = typeof(MyAIAgent.KernelMemory.Infrastructure.IoCExtension).Assembly
            .GetType("MyAIAgent.KernelMemory.Infrastructure.Extensions.PrefixedQueue", throwOnError: true)!;
        return (IQueue)Activator.CreateInstance(type, inner, Prefix)!;
    }
}
