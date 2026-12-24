/**
 * MyAIAgent | Host · Tests
 *
 * Checks that upload identifiers and index selection survive the in-process boundary.
 */

using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.KernelMemory;
using Microsoft.KernelMemory.Context;
using Moq;
using MyAIAgent.Gateway.Domain.Constants;
using MyAIAgent.Host.Adapters;

namespace MyAIAgent.Host.Tests.Integration;

public sealed class KernelMemoryAdapterTests
{
    [Fact]
    public async Task UploadDocumentAsync_WhenSubmitted_ShouldPreserveFilenameDocumentIdAndConfiguredIndex()
    {
        // Arrange
        await using var content = new MemoryStream([1, 2, 3]);
        using var cancellation = new CancellationTokenSource();
        var memory = new Mock<IKernelMemory>();
        memory.Setup(value => value.ImportDocumentAsync(content, "note.pdf", "document-7",
                It.IsAny<TagCollection>(), "index-1", It.IsAny<IEnumerable<string>>(),
                It.IsAny<IContext>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("document-7");
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["KernelMemory:KernelMemory:DefaultIndexName"] = "index-1",
        }).Build();
        var adapter = new InProcessKernelMemoryClient(memory.Object,
            NullLogger<InProcessKernelMemoryClient>.Instance, configuration);

        // Act
        var result = await adapter.UploadDocumentAsync("note.pdf", content, "document-7", cancellation.Token);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Data!.DocumentId.Should().Be("document-7");
        memory.Verify(value => value.ImportDocumentAsync(content, "note.pdf", "document-7",
            It.IsAny<TagCollection>(), "index-1", It.IsAny<IEnumerable<string>>(),
            It.IsAny<IContext>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task UploadDocumentAsync_WhenImportThrowsExpectedFailure_ShouldReturnUploadFailedWithoutLeakingDetail()
    {
        // Arrange
        await using var content = new MemoryStream([1]);
        var memory = new Mock<IKernelMemory>();
        memory.Setup(value => value.ImportDocumentAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<TagCollection>(), It.IsAny<string>(), It.IsAny<IEnumerable<string>>(),
                It.IsAny<IContext>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new KernelMemoryException("https://private-search.invalid failed"));
        var adapter = CreateAdapter(memory);

        // Act
        var result = await adapter.UploadDocumentAsync("note.pdf", content, "document-7", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.DocumentUploadFailed);
    }

    [Fact]
    public async Task UploadDocumentAsync_WhenImportTimesOut_ShouldReturnUploadFailed()
    {
        // Arrange
        await using var content = new MemoryStream([1]);
        var memory = new Mock<IKernelMemory>();
        memory.Setup(value => value.ImportDocumentAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<TagCollection>(), It.IsAny<string>(), It.IsAny<IEnumerable<string>>(),
                It.IsAny<IContext>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new OperationCanceledException());
        var adapter = CreateAdapter(memory);

        // Act
        var result = await adapter.UploadDocumentAsync("note.pdf", content, "document-7", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.DocumentUploadFailed);
    }

    [Fact]
    public async Task UploadDocumentAsync_WhenIdentityAuthenticationFails_ShouldReturnUploadFailed()
    {
        // Arrange
        await using var content = new MemoryStream([1]);
        var memory = new Mock<IKernelMemory>();
        memory.Setup(value => value.ImportDocumentAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<TagCollection>(), It.IsAny<string>(), It.IsAny<IEnumerable<string>>(),
                It.IsAny<IContext>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new Azure.Identity.AuthenticationFailedException("managed identity unavailable"));
        var adapter = CreateAdapter(memory);

        // Act
        var result = await adapter.UploadDocumentAsync("note.pdf", content, "document-7", CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.DocumentUploadFailed);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public async Task UploadDocumentAsync_WhenImportReturnsBlankId_ShouldReturnUploadFailed(string? returnedId)
    {
        // Arrange
        await using var content = new MemoryStream([1]);
        var memory = new Mock<IKernelMemory>();
        memory.Setup(value => value.ImportDocumentAsync(It.IsAny<Stream>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<TagCollection>(), It.IsAny<string>(), It.IsAny<IEnumerable<string>>(),
                It.IsAny<IContext>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(returnedId!);
        var adapter = CreateAdapter(memory);

        // Act
        var result = await adapter.UploadDocumentAsync("note.pdf", content, null, CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeFalse();
        result.Message.Should().Be(GatewayConstant.Errors.DocumentUploadFailed);
    }

    private static InProcessKernelMemoryClient CreateAdapter(Mock<IKernelMemory> memory) =>
        new(memory.Object, NullLogger<InProcessKernelMemoryClient>.Instance,
            new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["KernelMemory:KernelMemory:DefaultIndexName"] = "index-1",
            }).Build());
}
