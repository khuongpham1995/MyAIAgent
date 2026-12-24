/**
 * MyAIAgent | KernelMemory · Tests
 *
 * Verifies that Azure Blob document storage receives the explicit managed identity credential.
 */

using System.Reflection;
using Azure.Core;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.KernelMemory;
using Moq;
using MyAIAgent.KernelMemory.Infrastructure.Extensions;

namespace MyAIAgent.KernelMemory.Tests.Unit.Infrastructure;

public sealed class BlobsCredentialTests
{
    [Fact]
    public void CreateBlobsConfig_WhenAuthIsAzureIdentity_ShouldUseTheExplicitCredential()
    {
        // Arrange
        var credential = new Mock<TokenCredential>().Object;
        var configuration = Configure("AzureIdentity");

        // Act
        var config = KernelMemoryProviderExtension.CreateBlobsConfig(configuration, credential);

        // Assert
        StoredCredential(config).Should().BeSameAs(credential);
    }

    [Fact]
    public void CreateBlobsConfig_WhenAuthIsConnectionString_ShouldNotAttachTheCredential()
    {
        // Arrange
        var credential = new Mock<TokenCredential>().Object;
        var configuration = Configure("ConnectionString");

        // Act
        var config = KernelMemoryProviderExtension.CreateBlobsConfig(configuration, credential);

        // Assert
        StoredCredential(config).Should().BeNull();
    }

    private static IConfiguration Configure(string auth) => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["KernelMemory:Services:AzureBlobs:Auth"] = auth,
            ["KernelMemory:Services:AzureBlobs:Account"] = "account",
            ["KernelMemory:Services:AzureBlobs:ConnectionString"] = "UseDevelopmentStorage=true",
        }).Build();

    // The SDK exposes only SetCredential, so the stored value is read from its private field.
    private static TokenCredential? StoredCredential(AzureBlobsConfig config) => typeof(AzureBlobsConfig)
        .GetFields(BindingFlags.Instance | BindingFlags.NonPublic)
        .Where(field => typeof(TokenCredential).IsAssignableFrom(field.FieldType))
        .Select(field => field.GetValue(config) as TokenCredential)
        .FirstOrDefault();
}
