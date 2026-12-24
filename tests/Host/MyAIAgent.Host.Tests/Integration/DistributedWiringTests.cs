/**
 * MyAIAgent | Host · Tests
 *
 * Verifies the Production-composed distributed KernelMemory wiring without starting any queue consumer.
 */

using System.Reflection;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.KernelMemory.DataFormats;
using Microsoft.KernelMemory.Pipeline.Queue;
using MyAIAgent.KernelMemory.Infrastructure.Extensions;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class DistributedWiringTests
{
    [Fact]
    public async Task Build_WhenDistributedInProduction_ShouldRegisterOneHostedHandlerPerCatalogStep()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Production"));

        // Act
        var steps = app.Services.GetServices<IHostedService>()
            .Where(service => service.GetType().Namespace?.StartsWith("Microsoft.KernelMemory", StringComparison.Ordinal) == true)
            .Select(StepNameOf)
            .ToArray();

        // Assert
        steps.Should().BeEquivalentTo(KernelMemoryQueueCatalog.StepNames.Select(name => name.Replace('-', '_')));
    }

    [Fact]
    public async Task Build_WhenDistributedInProduction_ShouldBuildPrefixedQueuesFromTheResolvedFactory()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Production"));
        var factory = app.Services.GetRequiredService<QueueClientFactory>();

        // Act
        // The host owns and disposes its queue clients; disposing here would double-dispose the shared pipeline.
        var queue = factory.Build();

        // Assert
        queue.GetType().Name.Should().Be("PrefixedQueue");
        queue.GetType().Namespace.Should().Be("MyAIAgent.KernelMemory.Infrastructure.Extensions");
    }

    [Fact]
    public async Task Build_WhenOcrIsEnabled_ShouldOrderDocumentIntelligenceDecodersLastForOcrMimeTypes()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Production", new Dictionary<string, string?>
        {
            ["KernelMemory:KernelMemory:Ocr:Enabled"] = "true",
            ["KernelMemory:KernelMemory:Ocr:Tier"] = "F0",
            ["KernelMemory:KernelMemory:Ocr:Endpoint"] = "https://docintel.invalid/",
            ["KernelMemory:KernelMemory:Ocr:Auth"] = "ApiKey",
            ["KernelMemory:KernelMemory:Ocr:ApiKey"] = "offline-test-key",
        }));
        string[] mimeTypes =
        [
            "image/png", "image/jpeg", "application/pdf",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ];

        // Act
        var decoders = app.Services.GetServices<IContentDecoder>().ToArray();
        var selected = mimeTypes.ToDictionary(mime => mime, mime => decoders.Last(decoder => decoder.SupportsMimeType(mime)));

        // Assert
        decoders.Should().NotBeEmpty();
        selected.Values.Should().OnlyContain(decoder => decoder.GetType().Name.StartsWith("DocumentIntelligence", StringComparison.Ordinal));
        var firstOcr = Array.FindIndex(decoders, decoder => decoder.GetType().Name.StartsWith("DocumentIntelligence", StringComparison.Ordinal));
        decoders.Skip(firstOcr).Should().OnlyContain(decoder => decoder.GetType().Name.StartsWith("DocumentIntelligence", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Build_WhenOcrIsDisabled_ShouldNotRegisterDocumentIntelligenceDecoders()
    {
        // Arrange
        await using var app = HostBootstrap.Build(HostCompositionTests.CreateBuilder("Production"));

        // Act
        var decoders = app.Services.GetServices<IContentDecoder>().ToArray();

        // Assert
        decoders.Should().NotContain(decoder => decoder.GetType().Name.StartsWith("DocumentIntelligence", StringComparison.Ordinal));
    }

    // The SDK hides the step behind a private field; it is the only observable link to the queue it consumes.
    private static string StepNameOf(IHostedService service) =>
        (string)service.GetType().GetField("_stepName", BindingFlags.NonPublic | BindingFlags.Instance)!
            .GetValue(service)!;
}
