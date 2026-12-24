/**
 * MyAIAgent | Host · Adapters
 *
 * Submits the original filename and document identifier directly to the indexing orchestrator.
 */

using Microsoft.KernelMemory;
using MyAIAgent.Common.Application.Models;
using MyAIAgent.Common.Domain.Abstractions;
using MyAIAgent.Gateway.Application.Admin;
using MyAIAgent.Gateway.Application.Common.Interfaces;
using MyAIAgent.Gateway.Domain.Constants;

namespace MyAIAgent.Host.Adapters;

public sealed class InProcessKernelMemoryClient(IKernelMemory memory, ILogger<InProcessKernelMemoryClient> logger,
    IConfiguration configuration)
    : IKernelMemoryClient, IScoped
{
    public async Task<ResponseModel<DocumentUploadResult>> UploadDocumentAsync(string fileName, Stream content,
        string? documentId, CancellationToken cancellationToken)
    {
        using var timeout = AdapterTimeouts.Create(cancellationToken, AdapterTimeouts.Upload);
        try
        {
            var id = await memory.ImportDocumentAsync(content, fileName: fileName, documentId: documentId,
                index: configuration["KernelMemory:KernelMemory:DefaultIndexName"],
                cancellationToken: timeout.Token);
            return string.IsNullOrWhiteSpace(id)
                ? ResponseModel<DocumentUploadResult>.Fail(message: GatewayConstant.Errors.DocumentUploadFailed)
                : ResponseModel<DocumentUploadResult>.Succeed(new DocumentUploadResult(id, "accepted"));
        }
        catch (Exception ex) when (AdapterFailures.IsFailure(ex, cancellationToken))
        {
            logger.LogError(ex, "In-process document upload failed");
            return ResponseModel<DocumentUploadResult>.Fail(message: GatewayConstant.Errors.DocumentUploadFailed);
        }
    }
}
