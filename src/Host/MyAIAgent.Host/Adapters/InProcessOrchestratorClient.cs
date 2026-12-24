/**
 * MyAIAgent | Host · Adapters
 *
 * Dispatches Gateway operations to the Orchestrator while retaining safe edge response messages.
 */

using MapsterMapper;
using MediatR;
using MyAIAgent.Common.Application.Models;
using MyAIAgent.Common.Domain.Abstractions;
using MyAIAgent.Gateway.Application.Agents;
using MyAIAgent.Gateway.Application.Chat;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Gateway.Application.Conversations;
using MyAIAgent.Gateway.Domain.Constants;
using MyAIAgent.Orchestrator.Application.Agents.Commands.CreateAgent;
using MyAIAgent.Orchestrator.Application.Agents.Commands.DeleteAgent;
using MyAIAgent.Orchestrator.Application.Agents.Queries.ListAgents;
using MyAIAgent.Orchestrator.Application.Chat.Commands.Chat;
using MyAIAgent.Orchestrator.Application.Conversations.Commands.DeleteConversation;
using MyAIAgent.Orchestrator.Application.Conversations.Commands.RenameConversation;
using MyAIAgent.Orchestrator.Application.Conversations.Queries.GetConversation;
using MyAIAgent.Orchestrator.Application.Conversations.Queries.ListConversations;

namespace MyAIAgent.Host.Adapters;

public sealed class InProcessOrchestratorClient(
    ISender sender, IMapper mapper, ILogger<InProcessOrchestratorClient> logger) : IOrchestratorClient, IScoped
{
    public Task<ResponseModel<ChatGatewayResponse>> ChatAsync(string? sessionId, string userMessage, string userId,
        string? agentId, CancellationToken cancellationToken) =>
        Dispatch(new ChatCommand(sessionId, userMessage, userId, agentId),
            GatewayConstant.Errors.ChatFailed, value => mapper.Map<ChatGatewayResponse>(value), cancellationToken);

    public Task<ResponseModel<IReadOnlyList<AgentSummary>>> ListAgentsAsync(CancellationToken cancellationToken) =>
        Dispatch(new ListAgentsQuery(), GatewayConstant.Errors.AgentListFailed,
            value => mapper.Map<IReadOnlyList<AgentSummary>>(value), cancellationToken);

    public Task<ResponseModel<string>> CreateAgentAsync(string name, string instructions, string? mcpServerEndpoint,
        bool isDefault, IReadOnlyList<string>? enabledTools, CancellationToken cancellationToken) =>
        Dispatch(new CreateAgentCommand(name, instructions, mcpServerEndpoint ?? string.Empty, isDefault, enabledTools),
            GatewayConstant.Errors.AgentCreationFailed, value => value, cancellationToken);

    public Task<ResponseModel<bool>> DeleteAgentAsync(string agentId, CancellationToken cancellationToken) =>
        Dispatch(new DeleteAgentCommand(agentId), GatewayConstant.Errors.AgentDeletionFailed, value => value,
            cancellationToken, "Agent not found.");

    public Task<ResponseModel<IReadOnlyList<ConversationSummary>>> ListConversationsAsync(string userId, int page,
        int pageSize, CancellationToken cancellationToken) =>
        Dispatch(new ListConversationsQuery(userId, page, pageSize), GatewayConstant.Errors.ConversationListFailed,
            value => mapper.Map<IReadOnlyList<ConversationSummary>>(value), cancellationToken);

    public Task<ResponseModel<ConversationDetail>> GetConversationAsync(string sessionId, string userId,
        CancellationToken cancellationToken) =>
        Dispatch(new GetConversationQuery(sessionId, userId), GatewayConstant.Errors.ConversationLoadFailed,
            value => mapper.Map<ConversationDetail>(value), cancellationToken, GatewayConstant.Errors.ConversationNotFound);

    public Task<ResponseModel<bool>> RenameConversationAsync(string sessionId, string userId, string title,
        CancellationToken cancellationToken) =>
        Dispatch(new RenameConversationCommand(sessionId, userId, title), GatewayConstant.Errors.ConversationRenameFailed,
            value => value, cancellationToken, GatewayConstant.Errors.ConversationNotFound);

    public Task<ResponseModel<bool>> DeleteConversationAsync(string sessionId, string userId, CancellationToken cancellationToken) =>
        Dispatch(new DeleteConversationCommand(sessionId, userId), GatewayConstant.Errors.ConversationDeletionFailed,
            value => value, cancellationToken, GatewayConstant.Errors.ConversationNotFound);

    private async Task<ResponseModel<TOut>> Dispatch<TIn, TOut>(IRequest<ResponseModel<TIn>> request, string error,
        Func<TIn, TOut> map, CancellationToken cancellationToken, string? notFound = null)
    {
        using var timeout = AdapterTimeouts.Create(cancellationToken, AdapterTimeouts.Request);
        try
        {
            var response = await sender.Send(request, timeout.Token);
            if (!response.IsSuccess || response.Data is null)
                return ResponseModel<TOut>.Fail(message: notFound is not null && response.Message == notFound ? notFound : error);
            return ResponseModel<TOut>.Succeed(map(response.Data));
        }
        catch (Exception ex) when (AdapterFailures.IsFailure(ex, cancellationToken))
        {
            logger.LogError(ex, "In-process Orchestrator operation failed");
            return ResponseModel<TOut>.Fail(message: error);
        }
    }
}
