/**
 * MyAIAgent | Host · Tests
 *
 * Verifies that stored MCP origins resolve only through explicitly trusted in-process aliases.
 */

using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using MyAIAgent.Host;
using MyAIAgent.Orchestrator.Infrastructure.Helpers;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class McpEndpointIsolationTests
{
    [Fact]
    public async Task IsTrustedEndpoint_WhenLegacyAliasIsConfigured_ShouldAcceptOnlyItsProtocolPaths()
    {
        // Arrange
        const string legacyOrigin = "https://staging-mcpserver.internal.example.com";
        var builder = HostCompositionTests.CreateBuilder("Development", new Dictionary<string, string?>
        {
            ["Host:Mcp:TrustedAliases:0"] = legacyOrigin,
        });
        await using var app = HostBootstrap.Build(builder);
        var factory = app.Services.GetRequiredService<IInProcessMcpClientFactory>();

        // Act
        var root = factory.IsTrustedEndpoint(new Uri(legacyOrigin + "/"));
        var mcp = factory.IsTrustedEndpoint(new Uri(legacyOrigin + "/mcp"));
        var otherHost = factory.IsTrustedEndpoint(new Uri("https://untrusted.example.com/mcp"));
        var otherPath = factory.IsTrustedEndpoint(new Uri(legacyOrigin + "/admin"));

        // Assert
        root.Should().BeTrue();
        mcp.Should().BeTrue();
        otherHost.Should().BeFalse();
        otherPath.Should().BeFalse();
    }
}
