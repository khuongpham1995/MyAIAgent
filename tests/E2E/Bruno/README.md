# Local Bruno E2E

This collection exercises all 18 Gateway OpenAPI operations (16 business operations and two health routes), plus KernelMemory upload-status, search and exact document cleanup. The default local services use real Azure development dependencies. See [local setup](../../../docs/local-development.md#local-bruno-end-to-end-tests) before running.

```sh
npm ci --ignore-scripts
npm run e2e:local
npm run e2e:cleanup -- artifacts/e2e/<run>/manifest.json
```

Use Node 22.13 or newer. Start the four services yourself with their Development profiles, or with Aspire and `UseStandaloneServices=true`; the default Aspire topology is one Host process, which mounts none of the KernelMemory, Orchestrator or MCP routes this suite calls, so this suite does not exercise the Host. Keep KernelMemory's default `DataIngestion:OrchestrationType=InProcess`: F0 rejection assertions expect synchronous ingestion errors translated by Gateway into its safe 400 envelope. Configure OCR enabled, persistent Blob storage, and the dev-only database/index `myaiagent-test`. The runner cannot inspect the services' effective Azure resource settings; `E2E_DEV_RESOURCES_CONFIRMED` records the operator's confirmation, not remote attestation.

Run the entire collection through the npm wrapper, in sequence. Importing this directory into Bruno is useful for inspection, but the wrapper is responsible for initializing the manifest and cleaning up after failures. Do not run an arbitrary subset against real providers and assume cleanup happened.

## Coverage and assertions

- [api-coverage.json](api-coverage.json) maps each Gateway method/path to real request files. Offline tests compare it with the checked-in OpenAPI document. The live report also requires every applicable numbered request to execute assertions; a zero-test or silently skipped run cannot pass.
- Admin agent create/list/delete uses a temporary non-default agent with no enabled tools. Tool discovery exercises the Gateway-to-MCP path without invoking Tavily.
- JSON chat includes a follow-up; finite SSE requires session, nonempty deltas and terminal done. Conversation operations check persistence and rename/delete behavior. LLM wording is not asserted.
- Visitor cases use two run-specific JWT subjects, check cross-owner GET/PUT/DELETE return 404, and test invalid JWT and allowed/denied CORS origins. Development-mode normal-user requests do not prove Entra authorization or user isolation.
- [fixtures/manifest.json](fixtures/manifest.json) covers JPEG, PNG, TIFF, BMP, HEIC, scanned/native PDF, DOCX, XLSX, PPTX and HTML. Searches filter by exact documentId and check source filename and text markers. PDF/raster cases also check page numbers, including distinct markers on both scanned PDF pages. Native Office/HTML extraction does not prove embedded-image OCR.
- On F0, a three-page scanned PDF and a valid TIFF over 4 MiB must fail safely and yield no searchable content. On S0, the four corresponding rejection requests are explicitly skipped; these are not S0 maximum-limit tests. Provider fault injection, cancellation and startup/OCR-off validation stay in the existing offline .NET suites.

SSE requests deliberately use `Accept: */*` because [Bruno CLI skips `Accept: text/event-stream`](https://docs.usebruno.com/send-requests/REST/sse). The endpoint still returns SSE. Tests parse the completed response; they do not measure token latency or simulate a browser's streaming cancellation.

## Recovery and reports

The run manifest records client-selected document IDs before sending an upload and server-returned IDs before assertions. Cleanup deletes only those exact IDs and treats 404 as already deleted. Unknown server IDs after a failed create leave the run `INCOMPLETE`; review local logs and the manifest manually, without bulk-deleting the shared `development:anonymous` history. The configured public-chat agent is never changed or deleted.

Requests have a 150-second deadline, document polling a 120-second deadline, the main suite a 15-minute deadline, and cleanup a separate 120-second budget. Chat/upload are not automatically retried. Failed cleanup remains a failed run and can be retried with the manifest command above.

Artifacts stay under ignored `artifacts/e2e/<run>/`: metadata-only manifest, allowlisted `summary.json`, and `summary.junit.xml`. A cleanup retry writes `cleanup-summary.json` and `cleanup-summary.junit.xml` instead, so it never replaces the original run's evidence. The private temporary CLI report omits headers and bodies, is reduced to these summaries, and is removed. No signing key, service key, JWT or document content belongs in committed files. Missing prerequisites produce `BLOCKED`, never PASS.

## Offline verification

`npm run test:e2e:offline` runs the actual pinned CLI against a loopback HTTP stub for F0, S0 and truncated SSE, and tests manifest/cleanup/report behavior. `npm run quality` includes these tests without calling Azure. A passing stub test proves collection execution and assertions, not provider integration; only a successful live run can establish live E2E PASS.
