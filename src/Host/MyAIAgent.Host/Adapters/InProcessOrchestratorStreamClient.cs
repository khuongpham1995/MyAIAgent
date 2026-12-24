/**
 * MyAIAgent | Host · Adapters
 *
 * Preserves cancellation and terminal-event semantics across in-process chat streams.
 */

using System.Runtime.CompilerServices;
using MapsterMapper;
using MediatR;
using MyAIAgent.Common.Domain.Abstractions;
using MyAIAgent.Gateway.Application.Chat;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Gateway.Domain.Constants;
using MyAIAgent.Orchestrator.Application.Chat.Commands.StreamChat;

namespace MyAIAgent.Host.Adapters;

public sealed class InProcessOrchestratorStreamClient(
    ISender sender, IMapper mapper, ILogger<InProcessOrchestratorStreamClient> logger)
    : IOrchestratorStreamClient, IScoped
{
    public async IAsyncEnumerable<ChatStreamEvent> StreamChatAsync(string? sessionId, string userMessage,
        string userId, string? agentId, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        IAsyncEnumerator<MyAIAgent.Orchestrator.Application.Chat.ChatStreamEvent>? enumerator = null;
        var failed = false;
        // The former HTTP client limited the wait for the first event; an open stream may then run as long as needed.
        using var timeout = AdapterTimeouts.Create(cancellationToken, AdapterTimeouts.Stream);
        try
        {
            enumerator = sender.CreateStream(new StreamChatCommand(sessionId, userMessage, userId, agentId), timeout.Token)
                .GetAsyncEnumerator(timeout.Token);
        }
        catch (Exception ex) when (AdapterFailures.IsFailure(ex, cancellationToken))
        {
            logger.LogError(ex, "In-process chat stream could not start");
            failed = true;
        }
        if (failed || enumerator is null)
        {
            yield return ChatStreamEvent.Error(GatewayConstant.Errors.ChatFailed);
            yield break;
        }
        await using (enumerator)
        {
            var terminal = false;
            while (true)
            {
                bool next;
                try { next = await enumerator.MoveNextAsync(); }
                catch (Exception ex) when (AdapterFailures.IsFailure(ex, cancellationToken))
                {
                    logger.LogError(ex, "In-process chat stream failed");
                    failed = true;
                    break;
                }
                if (!next) break;
                timeout.CancelAfter(Timeout.InfiniteTimeSpan);
                var item = mapper.Map<ChatStreamEvent>(enumerator.Current);
                terminal |= item.IsTerminal;
                yield return item;
            }
            if (failed || !terminal)
                yield return ChatStreamEvent.Error(GatewayConstant.Errors.ChatFailed);
        }
    }
}
