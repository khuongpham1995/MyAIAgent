/**
 * MyAIAgent | Host · Tests
 *
 * Ties the KernelMemory queue inventory to the SDK pipeline steps and to the handlers the host registers.
 */

using System.Reflection;
using System.Text.Json;
using FluentAssertions;
using Microsoft.KernelMemory;
using Microsoft.KernelMemory.Configuration;
using MyAIAgent.KernelMemory.Infrastructure.Extensions;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class KernelMemoryQueueCatalogTests
{
    // The SDK ships no constants for its parallel handlers; their step names are fixed by the handler types.
    private static readonly string[] ParallelSteps = ["gen_embeddings_parallel", "summarize_parallel"];

    [Fact]
    public void StepNames_WhenNormalizedToPipelineSteps_ShouldEqualSdkStepsPlusParallelHandlers()
    {
        // Arrange
        var sdkSteps = new[]
        {
            Constants.PipelineStepsExtract, Constants.PipelineStepsPartition, Constants.PipelineStepsSummarize,
            Constants.PipelineStepsGenEmbeddings, Constants.PipelineStepsSaveRecords,
            Constants.PipelineStepsDeleteDocument, Constants.PipelineStepsDeleteIndex,
            Constants.PipelineStepsDeleteGeneratedFiles,
        };

        // Act
        var catalogSteps = KernelMemoryQueueCatalog.StepNames.Select(name => name.Replace('-', '_')).ToArray();

        // Assert
        catalogSteps.Should().BeEquivalentTo(sdkSteps.Concat(ParallelSteps));
        catalogSteps.Should().HaveCount(10);
    }

    [Fact]
    public void StepNames_WhenComparedWithDefaultHandlerConfig_ShouldEqualItsKeys()
    {
        // Arrange
        var buildDefaultHandlerConfig = typeof(MyAIAgent.KernelMemory.Infrastructure.IoCExtension)
            .GetMethod("BuildDefaultHandlerConfig", BindingFlags.NonPublic | BindingFlags.Static)!;

        // Act
        var handlers = (Dictionary<string, HandlerConfig>)buildDefaultHandlerConfig.Invoke(null, null)!;

        // Assert
        handlers.Keys.Should().BeEquivalentTo(KernelMemoryQueueCatalog.StepNames.Select(name => name.Replace('-', '_')));
        handlers.Values.Should().OnlyContain(handler => handler.Class.StartsWith("Microsoft.KernelMemory.Handlers.", StringComparison.Ordinal));
    }

    [Fact]
    public void QueueNames_WhenGeneratedForEveryPipelineStep_ShouldIncludeNormalAndPoisonQueues()
    {
        // Arrange
        const string prefix = "host-test-";
        var steps = KernelMemoryQueueCatalog.StepNames;

        // Act
        var queues = KernelMemoryQueueCatalog.QueueNames(prefix);

        // Assert
        queues.Should().OnlyHaveUniqueItems();
        queues.Should().BeEquivalentTo(steps.SelectMany(step => new[] { prefix + step, prefix + step + "-poison" }));
    }

    [Fact]
    public async Task QueueNames_WhenComparedWithDeploymentArtifact_ShouldUseEveryConfiguredQueue()
    {
        // Arrange
        var artifactPath = Path.Combine(RepositoryRoot(), "src", "Services", "KernelMemory",
            "MyAIAgent.KernelMemory.Infrastructure", "Configuration", "kernel-memory-queues.json");
        var names = JsonSerializer.Deserialize<string[]>(await File.ReadAllTextAsync(artifactPath))!;

        // Act
        var steps = KernelMemoryQueueCatalog.StepNames;

        // Assert
        steps.Should().Equal(names);
    }

    private static string RepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "package.json")))
            directory = directory.Parent;
        return directory?.FullName ?? throw new InvalidOperationException("Repository root not found.");
    }
}
