# MyAIAgent Postman collection

Import `MyAIAgent.postman_collection.json` and either `Local.postman_environment.json` or `Staging.postman_environment.json` from this directory into Postman. The collection covers the current Gateway API, direct Orchestrator and KernelMemory routes, and stateless MCP transport. It includes smoke checks, negative cases, full document ingestion checks, and cleanup requests. The JSON uses the [Postman Collection v2.1 format](https://schema.postman.com/collection/v2.1.0).

From the repository root, `npm run postman:generate` regenerates the checked-in collection and environments. `npm run postman:bundle` prepares the ignored `artifacts/postman/MyAIAgent/` directory for sharing; its final ZIP must contain the collection, both environments, this README, and all 13 fixtures. `npm run test:postman` is the repository's offline collection check. None of these commands starts local services or verifies a live Azure deployment.

## Files and working directory

For a direct repository import, set Postman's **Working Directory** to `tests/E2E/Bruno` (the absolute path in your clone). Upload requests use relative paths such as `fixtures/file.ext`, and reuse the fixtures in that directory. For an extracted bundle, set **Working Directory** to the extracted `MyAIAgent` root containing `fixtures/`. Enable Postman's file access to that working directory when prompted. A wrong working directory causes upload failures before the API receives a request.

Select one environment before sending requests. Validated destinations, index names, and generated document IDs are pinned to request-local variables so Runner data files cannot replace them. The defaults are:

| Environment | Gateway | Auth mode | Direct services |
| --- | --- | --- | --- |
| Local | `http://localhost:5200` | `development` | Orchestrator `http://localhost:5100`, KernelMemory `http://localhost:5227`, McpServer `http://localhost:5255`; `internalServicesEnabled=true` |
| Staging | `https://myaiagent-staging-gateway.purpleisland-a66ae1a7.southeastasia.azurecontainerapps.io` | `entra` | Internal URLs blank; `internalServicesEnabled=false` |

Internal service requests require local access or private network access to those services. Do not expose internal services publicly for this collection. A staging run without internal connectivity can exercise Gateway requests, but it cannot verify direct ingestion, search, and cleanup, so it is not a full end-to-end PASS.

## Authentication and server prerequisites

The imported environments leave these six secret values blank, with Postman's secret variable type: `accessToken`, `visitorTokenA`, `visitorTokenB`, `orchestratorServiceKey`, `kernelMemoryServiceKey`, and `mcpServiceKey`. Fill only the values needed by the selected folders in your local Postman environment. Do not export populated environments or put credentials in a ZIP or source control.

For Gateway user routes, set `accessToken` to a current Entra access token for the API. For local development, one way to obtain it is:

```sh
az account get-access-token --resource api://e75d6ce6-0b45-464a-a2d6-2b1519eafe56 --query accessToken -o tsv
```

Paste the output into the secret variable. The identity needs `Agent.Admin` for admin requests and `Chat.Access` for chat requests; an Admin role covering both is sufficient. Renew the token when it expires. Development mode does not prove deployed Entra authorization or user isolation.

Direct Orchestrator, KernelMemory, and MCP requests use their respective service keys when the service requires them. Their authorization header carries the **raw key**, without a `Bearer` prefix. Use the environment's optional header-name variables if your deployment uses custom service-key header names. Keep service keys out of request URLs and shared artifacts.

Visitor-positive cases require valid JWTs with **distinct subjects** in `visitorTokenA` and `visitorTokenB`, issued by your own backend. This collection does not mint tokens or include a signing key. Staging currently has public chat disabled, so `publicChatEnabled=false` skips those positive cases. Configure the server's public-chat endpoint and agent first, then set `publicChatEnabled=true` only when the two tokens are valid. With publicChatEnabled=false, the Gateway public-route availability check expects 404; visitor-positive, invalid-token, and CORS scenarios are skipped.

For document checks, use a disposable test index (`indexName=myaiagent-test` by default), enable OCR for image and scanned-PDF fixtures, and use persistent storage so status and search can observe ingestion. Set `ocrTier=F0` only when the server uses F0. The F0 rejection checks expect a safe 400 response for a three-page scanned PDF and a TIFF larger than 4 MiB; they require KernelMemory's `DataIngestion:OrchestrationType=InProcess`. With ocrTier=S0, those two fixtures are expected to upload and become searchable. This does not test the S0 maximum limits.

## Run sequence

1. Import the collection and chosen environment, set the Working Directory and required secrets, then confirm the target URLs and feature flags.
2. Leave `runMode=smoke` for the first run in either environment. Use Postman's [Collection Runner](https://learning.postman.com/docs/tests-and-scripts/running-collections/intro-to-collection-runs/configure-collection-run/) in collection order, with one iteration and no parallel requests. Review test results and skipped gates.
3. For an explicitly authorized provider run, set `runMode=full`, confirm the disposable index and required credentials, then run in collection order. Full mode performs mutations and may incur chat, embedding, OCR, and Tavily charges. Do not interpret skipped paid or internal requests as passed assertions.
4. Run Gateway > Cleanup and the Cleanup requests under Orchestrator and KernelMemory after the full run, including after a failed or interrupted run. Keep the same environment, `indexName`, user/visitor credentials, and collection variable state. Confirm that the `owned*` ID ledgers are empty or marked cleaned before discarding the run state.

Full mode covers all 18 Gateway operations, including negative cases; 13 document fixtures, including F0 rejection probes; nine direct Orchestrator operations; eight direct KernelMemory operations; and MCP protocol/tool requests. The 13 fixtures are JPEG, PNG, TIFF, BMP, HEIC, two-page scanned PDF, native PDF, DOCX, XLSX, PPTX, HTML, plus the three-page scanned PDF and over-4-MiB TIFF rejection fixtures. Document status/search checks poll every two seconds for at most 120 seconds. Gateway uploads expect 200; direct KernelMemory uploads and deletes expect 202. Failed status/search polling is a failed check, not an automatic retry of a mutating upload.

The collection captures created IDs in collection variables and `owned*` ledgers. Cleanup requests use only exact IDs created by that collection run. The direct KernelMemory `DELETE /indexes` request is gated separately: set a disposable index name beginning `postman-` that differs from `indexName` before enabling it. Never aim that request at `myaiagent-test` or another shared index.

If a create request reaches the server but its response is lost, its server ID may be unknown to the collection. Review server logs and test data manually; never bulk-delete conversations, agents, documents, or indexes to compensate. If collection variables are lost, recover exact IDs from your own run evidence before manual cleanup. Re-run the relevant Cleanup requests with the same credentials after a cleanup failure; a 404 for an already deleted exact ID is acceptable.

Chat SSE assertions parse the completed response and require session, nonempty delta, and terminal done events. KernelMemory answer SSE must contain nonempty successful answer frames ending with `[DONE]`; error states are rejected even when `[DONE]` is present. They do not prove first-token latency or browser cancellation behavior. MCP requests use protocol version `2025-11-25` and `Accept: application/json, text/event-stream`; successful SSE carries JSON in `data:` frames, notifications return 202, and stateless mode has no `Mcp-Session-Id`. `GET` and `DELETE /mcp` are expected to return 405.

A completed Runner result only establishes the checks that actually executed against the selected environment. Record skipped gates and unresolved cleanup alongside the result. For a repeatable local live E2E run with a persisted cleanup manifest, use the repository's Bruno runner instead.
