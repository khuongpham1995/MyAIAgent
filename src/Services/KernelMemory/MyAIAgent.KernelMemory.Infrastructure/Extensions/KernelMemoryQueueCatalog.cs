/**
 * MyAIAgent | KernelMemory · Infrastructure
 *
 * Provides the canonical KernelMemory queue names shared with deployment scale rules.
 */

using System.Text.Json;

namespace MyAIAgent.KernelMemory.Infrastructure.Extensions;

public static class KernelMemoryQueueCatalog
{
    public const string PoisonSuffix = "-poison";

    private static readonly Lazy<IReadOnlyList<string>> Names = new(LoadNames);

    public static IReadOnlyList<string> StepNames => Names.Value;

    public static IReadOnlyList<string> QueueNames(string prefix)
    {
        ValidatePrefix(prefix);
        return Names.Value.SelectMany(name => new[] { prefix + name, prefix + name + PoisonSuffix }).ToArray();
    }

    public static void ValidatePrefix(string prefix)
    {
        if (string.IsNullOrEmpty(prefix) || prefix.Length > 25
            || !prefix.EndsWith("-", StringComparison.Ordinal)
            || !char.IsAsciiLetterOrDigit(prefix[0]) || prefix.Contains("--", StringComparison.Ordinal)
            || !prefix.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-'))
            throw new InvalidOperationException("KernelMemory:Services:AzureQueues:QueuePrefix must be lowercase letters, digits, and hyphens, end with a hyphen, and be at most 25 characters.");
    }

    private static IReadOnlyList<string> LoadNames()
    {
        using var stream = typeof(KernelMemoryQueueCatalog).Assembly.GetManifestResourceStream(
            "MyAIAgent.KernelMemory.Infrastructure.KernelMemoryQueues.json")
            ?? throw new InvalidOperationException("The KernelMemory queue catalog is missing.");
        var names = JsonSerializer.Deserialize<string[]>(stream)
            ?? throw new InvalidOperationException("The KernelMemory queue catalog is empty.");
        if (names.Length != 10 || names.Distinct(StringComparer.Ordinal).Count() != names.Length)
            throw new InvalidOperationException("The KernelMemory queue catalog must contain ten unique steps.");
        return names;
    }
}
