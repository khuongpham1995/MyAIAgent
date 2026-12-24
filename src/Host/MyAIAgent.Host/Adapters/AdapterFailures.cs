/**
 * MyAIAgent | Host · Adapters
 *
 * Enumerates provider and application failures, and the former per-call timeouts, translated at the former HTTP service boundary.
 */

using Azure;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.KernelMemory;
using ModelContextProtocol;
using MyAIAgent.Orchestrator.Application.Common.Exceptions;

namespace MyAIAgent.Host.Adapters;

internal static class AdapterFailures
{
    internal static bool IsExpected(Exception exception) => exception is
        ValidationException or InvalidOperationException or ArgumentException or HttpRequestException or IOException
        or RequestFailedException or DbUpdateException or Microsoft.Azure.Cosmos.CosmosException
        or KernelMemoryException or McpException or TimeoutException or NotSupportedException
        or System.ClientModel.ClientResultException or System.Text.Json.JsonException
        or PersistenceException or AiProviderException or AgentNotFoundException
        or Azure.Identity.AuthenticationFailedException or UnauthorizedAccessException;

    // An operation timeout surfaces as cancellation of the linked token while the caller is still connected.
    internal static bool IsTimeout(Exception exception, CancellationToken callerToken) =>
        exception is OperationCanceledException && !callerToken.IsCancellationRequested;

    internal static bool IsFailure(Exception exception, CancellationToken callerToken) =>
        IsExpected(exception) || IsTimeout(exception, callerToken);
}
