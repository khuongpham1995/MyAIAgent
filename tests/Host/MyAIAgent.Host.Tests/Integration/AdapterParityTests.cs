/**
 * MyAIAgent | Host · Tests
 *
 * Locks the Gateway-facing failure and stream behavior while replacing HTTP with in-process calls.
 */

using System.Runtime.CompilerServices;
using FluentAssertions;
using FluentValidation;
using Mapster;
using MapsterMapper;
using MediatR;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using MyAIAgent.Common.Application.Models;
using MyAIAgent.Gateway.Domain.Constants;
using MyAIAgent.Host.Adapters;
using MyAIAgent.Host.Mappings;
using MyAIAgent.Orchestrator.Application.Agents.Commands.DeleteAgent;
using MyAIAgent.Orchestrator.Application.Agents.Queries.ListAgents;
using MyAIAgent.Orchestrator.Application.Chat.Commands.StreamChat;
using MyAIAgent.Orchestrator.Application.Common.Exceptions;
using MyAIAgent.Orchestrator.Application.Conversations.Queries.GetConversation;
using GatewayStreamEvent = MyAIAgent.Gateway.Application.Chat.ChatStreamEvent;
using OrchestratorStreamEvent = MyAIAgent.Orchestrator.Application.Chat.ChatStreamEvent;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class AdapterParityTests
{
    [Fact]
    public async Task DeleteAgentAsync_WhenValidationFails_ShouldReturnGatewayFailureEnvelope()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.Send(It.IsAny<DeleteAgentCommand>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new ValidationException("invalid agent id"));
        var adapter = CreateOrchestratorClient(sender);

        // Act
        var result = await adapter.DeleteAgentAsync("!", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.AgentDeletionFailed);
    }

    [Fact]
    public async Task GetConversationAsync_WhenNotFound_ShouldReturnGatewayNotFoundMessage()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.Send(It.IsAny<GetConversationQuery>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(ResponseModel<MyAIAgent.Orchestrator.Application.Conversations.ConversationDetail>
                .Fail(message: GatewayConstant.Errors.ConversationNotFound));
        var adapter = CreateOrchestratorClient(sender);

        // Act
        var result = await adapter.GetConversationAsync("session", "user", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.ConversationNotFound);
    }

    [Fact]
    public async Task ListAgentsAsync_WhenUnexpectedProviderError_ShouldReturnGatewayFailureEnvelope()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.Send(It.IsAny<ListAgentsQuery>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("private provider address"));
        var adapter = CreateOrchestratorClient(sender);

        // Act
        var result = await adapter.ListAgentsAsync(CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.AgentListFailed);
    }

    [Fact]
    public async Task DeleteAgentAsync_WhenOperationTimesOut_ShouldReturnSafeFailure()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.Send(It.IsAny<DeleteAgentCommand>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new OperationCanceledException());
        var adapter = CreateOrchestratorClient(sender);

        // Act
        var result = await adapter.DeleteAgentAsync("agent", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.AgentDeletionFailed);
    }

    [Fact]
    public async Task DeleteAgentAsync_WhenCancelled_ShouldPropagateCallerCancellation()
    {
        // Arrange
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var sender = new Mock<ISender>();
        sender.Setup(value => value.Send(It.IsAny<DeleteAgentCommand>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new OperationCanceledException(cancellation.Token));
        var adapter = CreateOrchestratorClient(sender);

        // Act
        var operation = () => adapter.DeleteAgentAsync("agent", cancellation.Token);

        // Assert
        await operation.Should().ThrowAsync<OperationCanceledException>();
        sender.Verify(value => value.Send(It.IsAny<DeleteAgentCommand>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task DeleteAgentAsync_WhenPersistenceFails_ShouldReturnSafeFailureInsteadOfThrowing()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.Send(It.IsAny<DeleteAgentCommand>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new PersistenceException("Saving changes failed.", new InvalidOperationException("cosmos")));
        var adapter = CreateOrchestratorClient(sender);

        // Act
        var result = await adapter.DeleteAgentAsync("agent", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.AgentDeletionFailed);
    }

    [Fact]
    public async Task StreamChatAsync_WhenPersistenceFailsAfterDeltas_ShouldEndWithGatewayErrorEvent()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.CreateStream(It.IsAny<StreamChatCommand>(), It.IsAny<CancellationToken>()))
            .Returns(PersistenceFailingStream());
        var adapter = CreateStreamClient(sender);

        // Act
        var events = await CollectAsync(adapter.StreamChatAsync(null, "hello", "user", null, CancellationToken.None));

        // Assert
        events.Should().Contain(value => value.Text == "partial");
        events[^1].Type.Should().Be(GatewayStreamEvent.ErrorType);
        events[^1].Message.Should().Be(GatewayConstant.Errors.ChatFailed);
    }

    [Fact]
    public async Task StreamChatAsync_WhenSourceBreaks_ShouldEndWithGatewayErrorEvent()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.CreateStream(It.IsAny<StreamChatCommand>(), It.IsAny<CancellationToken>()))
            .Returns(BrokenStream());
        var adapter = CreateStreamClient(sender);

        // Act
        var events = await CollectAsync(adapter.StreamChatAsync(null, "hello", "user", null, CancellationToken.None));

        // Assert
        events.Should().ContainSingle(value => value.Type == GatewayStreamEvent.ErrorType);
        events[^1].Message.Should().Be(GatewayConstant.Errors.ChatFailed);
    }

    [Fact]
    public async Task StreamChatAsync_WhenSourceHasNoTerminalEvent_ShouldEndWithGatewayErrorEvent()
    {
        // Arrange
        var sender = new Mock<ISender>();
        sender.Setup(value => value.CreateStream(It.IsAny<StreamChatCommand>(), It.IsAny<CancellationToken>()))
            .Returns(UnterminatedStream());
        var adapter = CreateStreamClient(sender);

        // Act
        var events = await CollectAsync(adapter.StreamChatAsync(null, "hello", "user", null, CancellationToken.None));

        // Assert
        events.Should().ContainSingle(value => value.Type == GatewayStreamEvent.ErrorType);
        events[^1].Message.Should().Be(GatewayConstant.Errors.ChatFailed);
    }

    [Fact]
    public async Task StreamChatAsync_WhenCancelled_ShouldPropagateCallerCancellation()
    {
        // Arrange
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var sender = new Mock<ISender>();
        sender.Setup(value => value.CreateStream(It.IsAny<StreamChatCommand>(), It.IsAny<CancellationToken>()))
            .Returns(CancelledStream());
        var adapter = CreateStreamClient(sender);

        // Act
        var operation = () => CollectAsync(adapter.StreamChatAsync(null, "hello", "user", null, cancellation.Token));

        // Assert
        await operation.Should().ThrowAsync<OperationCanceledException>();
        sender.Verify(value => value.CreateStream(It.IsAny<StreamChatCommand>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    private static InProcessOrchestratorClient CreateOrchestratorClient(Mock<ISender> sender) =>
        new(sender.Object, CreateMapper(), NullLogger<InProcessOrchestratorClient>.Instance);

    private static InProcessOrchestratorStreamClient CreateStreamClient(Mock<ISender> sender) =>
        new(sender.Object, CreateMapper(), NullLogger<InProcessOrchestratorStreamClient>.Instance);

    private static IMapper CreateMapper()
    {
        var config = new TypeAdapterConfig();
        new ModuleMapping().Register(config);
        return new Mapper(config);
    }

    private static async Task<List<GatewayStreamEvent>> CollectAsync(IAsyncEnumerable<GatewayStreamEvent> source)
    {
        var events = new List<GatewayStreamEvent>();
        await foreach (var item in source)
            events.Add(item);
        return events;
    }

    private static async IAsyncEnumerable<OrchestratorStreamEvent> BrokenStream(
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        yield return OrchestratorStreamEvent.Session("session");
        await Task.Yield();
        cancellationToken.ThrowIfCancellationRequested();
        throw new IOException("stream transport closed");
    }

    private static async IAsyncEnumerable<OrchestratorStreamEvent> PersistenceFailingStream()
    {
        yield return OrchestratorStreamEvent.Session("session");
        await Task.Yield();
        yield return OrchestratorStreamEvent.Delta("partial");
        throw new PersistenceException("Saving changes failed.", new InvalidOperationException("cosmos"));
    }

    private static async IAsyncEnumerable<OrchestratorStreamEvent> UnterminatedStream()
    {
        yield return OrchestratorStreamEvent.Session("session");
        await Task.Yield();
        yield return OrchestratorStreamEvent.Delta("partial");
    }

    private static async IAsyncEnumerable<OrchestratorStreamEvent> CancelledStream(
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        await Task.Yield();
        cancellationToken.ThrowIfCancellationRequested();
        yield return OrchestratorStreamEvent.Done("session");
    }
}
