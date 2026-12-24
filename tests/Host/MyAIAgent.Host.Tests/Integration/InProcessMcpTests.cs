/**
 * MyAIAgent | Host · Tests
 *
 * Verifies the in-process MCP session, trusted-alias tool resolution and discovery failure mapping offline.
 */

using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using MyAIAgent.Common.Infrastructure.Http;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Gateway.Domain.Constants;
using MyAIAgent.Host.Adapters;
using MyAIAgent.McpServer.Domain.Constants;
using MyAIAgent.Orchestrator.Domain.Entities;
using MyAIAgent.Orchestrator.Infrastructure.Helpers;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class InProcessMcpTests
{
    private const string LegacyAlias = "https://legacy-mcp.example.com";

    private static readonly string[] ToolNames =
        [McpServerConstant.WebSearchToolName, McpServerConstant.ReadWebPageToolName];

    [Fact]
    public async Task ConnectAsync_WhenListingTools_ShouldExposeEveryMcpServerConstantTool()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Development"));
        var factory = app.Services.GetRequiredService<IInProcessMcpClientFactory>();

        // Act
        await using var session = await factory.ConnectAsync(CancellationToken.None);
        var tools = await session.Client.ListToolsAsync(cancellationToken: CancellationToken.None);

        // Assert
        tools.Select(tool => tool.Name).Should().BeEquivalentTo(ToolNames);
    }

    [Fact]
    public async Task DisposeAsync_WhenSessionIsDisposed_ShouldReleaseTheSessionAndTolerateRepeatedDisposal()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Development"));
        var factory = app.Services.GetRequiredService<IInProcessMcpClientFactory>();
        var session = await factory.ConnectAsync(CancellationToken.None);
        var client = session.Client;

        // Act
        await session.DisposeAsync();
        var repeated = async () => await session.DisposeAsync();
        var listAfterDispose = async () => await client.ListToolsAsync(cancellationToken: CancellationToken.None);

        // Assert
        await repeated.Should().NotThrowAsync();
        await listAfterDispose.Should().ThrowAsync<Exception>();
    }

    [Fact]
    public async Task DisposeAsync_WhenCallerTokenWasCancelled_ShouldNotThrow()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Development"));
        var factory = app.Services.GetRequiredService<IInProcessMcpClientFactory>();
        using var cancellation = new CancellationTokenSource();
        var session = await factory.ConnectAsync(cancellation.Token);
        await cancellation.CancelAsync();

        // Act
        var dispose = async () => await session.DisposeAsync();

        // Assert
        await dispose.Should().NotThrowAsync();
    }

    [Fact]
    public async Task ListToolsAsync_WhenResolvedFromHost_ShouldReturnMcpServerConstantTools()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Development"));
        using var scope = app.Services.CreateScope();
        var client = scope.ServiceProvider.GetRequiredService<IMcpServerClient>();

        // Act
        var result = await client.ListToolsAsync(CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Data!.Select(tool => tool.Name).Should().BeEquivalentTo(ToolNames);
    }

    [Fact]
    public async Task ListToolsAsync_WhenDiscoveryTimesOut_ShouldReturnToolListFailed()
    {
        // Arrange
        var factory = new Mock<IInProcessMcpClientFactory>();
        factory.Setup(value => value.ConnectAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new OperationCanceledException());
        var client = new InProcessMcpServerClient(factory.Object,
            Microsoft.Extensions.Logging.Abstractions.NullLogger<InProcessMcpServerClient>.Instance);

        // Act
        var result = await client.ListToolsAsync(CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.ToolListFailed);
    }

    [Fact]
    public async Task ListToolsAsync_WhenSessionConnectionFails_ShouldReturnToolListFailed()
    {
        // Arrange
        var factory = new Mock<IInProcessMcpClientFactory>();
        factory.Setup(value => value.ConnectAsync(It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("private handshake detail"));
        var client = new InProcessMcpServerClient(factory.Object,
            Microsoft.Extensions.Logging.Abstractions.NullLogger<InProcessMcpServerClient>.Instance);

        // Act
        var result = await client.ListToolsAsync(CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.ToolListFailed);
    }

    [Theory]
    [InlineData(LegacyAlias + "/mcp")]
    [InlineData(LegacyAlias + "/mcp/")]
    [InlineData(LegacyAlias + "/")]
    public async Task GetAgentToolsAsync_WhenEndpointIsTrustedLegacyAlias_ShouldResolveEnabledToolsInProcess(string endpoint)
    {
        // Arrange
        await using var app = HostBootstrap.Build(CreateAliasBuilder());
        using var scope = app.Services.CreateScope();
        var helper = scope.ServiceProvider.GetRequiredService<IAgentHelper>();
        var agent = new AgentDefinition { McpServerEndpoint = endpoint };
        agent.AgentTools.Add(new AgentTool { Name = McpServerConstant.WebSearchToolName, IsEnabled = true });
        agent.AgentTools.Add(new AgentTool { Name = McpServerConstant.ReadWebPageToolName, IsEnabled = false });

        // Act
        await using var tools = await helper.GetAgentToolsAsync(agent, CancellationToken.None);

        // Assert
        tools.Tools.Select(tool => tool.Name).Should().Equal(McpServerConstant.WebSearchToolName);
    }

    [Fact]
    public async Task GetAgentToolsAsync_WhenEndpointIsUntrusted_ShouldStillBeBlockedWhileFactoryIsPresent()
    {
        // Arrange
        await using var app = HostBootstrap.Build(CreateAliasBuilder());
        using var scope = app.Services.CreateScope();
        var helper = scope.ServiceProvider.GetRequiredService<IAgentHelper>();
        var agent = new AgentDefinition { McpServerEndpoint = "https://untrusted.example.net/mcp" };
        agent.AgentTools.Add(new AgentTool { Name = McpServerConstant.WebSearchToolName, IsEnabled = true });

        // Act
        var resolve = async () => await helper.GetAgentToolsAsync(agent, CancellationToken.None);

        // Assert
        scope.ServiceProvider.GetService<IInProcessMcpClientFactory>().Should().NotBeNull();
        await resolve.Should().ThrowAsync<OutboundDestinationBlockedException>();
    }

    [Fact]
    public async Task GetAgentToolsAsync_WhenTrustedOriginIsNotInProcess_ShouldFailClosedInsteadOfOpeningHttp()
    {
        // Arrange
        var builder = CreateAliasBuilder();
        foreach (var descriptor in builder.Services.Where(item => item.ServiceType == typeof(IInProcessMcpClientFactory)).ToList())
            builder.Services.Remove(descriptor);
        var factory = new Mock<IInProcessMcpClientFactory>();
        factory.Setup(value => value.IsTrustedEndpoint(It.IsAny<Uri>())).Returns(false);
        builder.Services.AddSingleton(factory.Object);
        await using var app = HostBootstrap.Build(builder);
        using var scope = app.Services.CreateScope();
        var helper = scope.ServiceProvider.GetRequiredService<IAgentHelper>();
        var agent = new AgentDefinition { McpServerEndpoint = "http://localhost:5255/mcp" };
        agent.AgentTools.Add(new AgentTool { Name = McpServerConstant.WebSearchToolName, IsEnabled = true });

        // Act
        var resolve = async () => await helper.GetAgentToolsAsync(agent, CancellationToken.None);

        // Assert
        await resolve.Should().ThrowAsync<OutboundDestinationBlockedException>();
        factory.Verify(value => value.ConnectAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Theory]
    [InlineData(LegacyAlias + "/admin")]
    [InlineData(LegacyAlias + "/mcp?token=1")]
    [InlineData("https://user:pass@legacy-mcp.example.com/mcp")]
    public async Task IsTrustedEndpoint_WhenAliasHostHasDisallowedShape_ShouldReturnFalse(string endpoint)
    {
        // Arrange
        await using var app = HostBootstrap.Build(CreateAliasBuilder());
        var factory = app.Services.GetRequiredService<IInProcessMcpClientFactory>();

        // Act
        var trusted = factory.IsTrustedEndpoint(new Uri(endpoint));

        // Assert
        trusted.Should().BeFalse();
    }

    private static Microsoft.AspNetCore.Builder.WebApplicationBuilder CreateAliasBuilder() =>
        HostCompositionTests.CreateBuilder("Development", new Dictionary<string, string?>
        {
            ["Host:Mcp:TrustedAliases:0"] = LegacyAlias,
        });
}
