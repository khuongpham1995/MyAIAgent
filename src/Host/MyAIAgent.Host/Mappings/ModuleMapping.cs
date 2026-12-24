/**
 * MyAIAgent | Host · Mappings
 *
 * Translates module response contracts only at the composition boundary.
 */

using Mapster;
using GApp = MyAIAgent.Gateway.Application;
using OApp = MyAIAgent.Orchestrator.Application;

namespace MyAIAgent.Host.Mappings;

public sealed class ModuleMapping : IRegister
{
    public void Register(TypeAdapterConfig config)
    {
        config.NewConfig<OApp.Chat.ChatResponse, GApp.Chat.ChatGatewayResponse>();
        config.NewConfig<OApp.Chat.ChatStreamEvent, GApp.Chat.ChatStreamEvent>();
        config.NewConfig<OApp.Agents.AgentSummary, GApp.Agents.AgentSummary>()
            .Map(destination => destination.EnabledTools, source => source.EnabledTools.Select(tool => tool.Name).ToList());
        config.NewConfig<OApp.Conversations.ConversationSummary, GApp.Conversations.ConversationSummary>();
        config.NewConfig<OApp.Conversations.ConversationDetail, GApp.Conversations.ConversationDetail>();
        config.NewConfig<OApp.Conversations.ConversationMessage, GApp.Conversations.ConversationMessage>();
    }
}
