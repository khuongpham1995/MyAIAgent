/**
 * MyAIAgent | Host · Presentation
 *
 * Runs the single public host while business modules remain private in-process collaborators.
 */

namespace MyAIAgent.Host;

public static class Program
{
    public static async Task Main(string[] args)
    {
        var builder = HostBootstrap.CreateBuilder(new WebApplicationOptions { Args = args });
        await using var app = HostBootstrap.Build(builder);
        await app.RunAsync();
    }
}
