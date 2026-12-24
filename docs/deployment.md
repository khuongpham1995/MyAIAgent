# Azure Container Apps delivery

Provision Azure dependencies and deliver the modular host to Container Apps as one app. This describes configured automation, not a completed production deployment. For Aspire, see [local development](local-development.md).

**Checks:** PRs and `main` pushes run CI.

**Release:** successful `main` CI → build the `myaiagent-host` image once (the Dockerfile default `PROJECT`) → staging + smoke tests → production approval → promote the same digest. CD deploys only `infra/monolith.bicep`; it never deploys the four legacy apps (`infra/apps.bicep` is retained only for reference and rollback by an operator). Manual CD with a previous release SHA provides rollback.

## Delivery commands

Install Node.js 20.6+, then run from the repository root:

```bash
npm ci --ignore-scripts
npm run deploy:aca -- staging <host-image>
npm run deploy:smoke -- <host-fqdn> <Entra-audience>
```

CI/CD installs the same locked tools. Deployment writes the validated host hostname (the app's default ingress FQDN) to `GITHUB_OUTPUT` in Actions. Smoke checks poll readiness for up to 300 seconds, which covers a wake from zero replicas.

Gateway documentation is available at `/scalar/kyle-ai-agent`, with its OpenAPI document at `/openapi/kyle-ai-agent.json`. Development enables the UI by default. Deployed environments run as Production and disable it by default. Set `GATEWAY_DOCUMENTATION_ENABLED=true` for an environment to enable both routes, or `false` to disable them explicitly. The deployment script accepts only lowercase `true` or `false`; omitting the variable uses the Bicep default of `false`. For a staging-only rollout, set it only in the staging environment and run the staging deployment. Production stays disabled unless explicitly enabled.

For GitHub CD, set `GATEWAY_DOCUMENTATION_ENABLED` as a staging Environment variable; the workflow forwards it to the deploy script and defaults to `false` when unset. For local CLI deployment, set the process environment variable before running `npm run deploy:aca`.

When enabled, the UI and OpenAPI document are publicly readable. API calls made from Scalar still require the same Entra access token and roles as other clients. Enter a token in the UI for the current session; deployment does not prefill or persist tokens.

All four services default to `AppConfiguration:Enabled=false` in their base `appsettings.json`. With this value (or when the flag is absent), startup skips the AAC provider, identity/endpoint validation for AAC, Key Vault references stored in AAC, and AAC refresh middleware. Existing appsettings, environment variables, and Container Apps Key Vault secret references remain available. An AAC endpoint alone does not enable AAC.

To restore AAC loading, set `AppConfiguration__Enabled=true` on each service that should use it and restart the service. Keep its HTTPS `AppConfiguration__Endpoint`, service `AppConfiguration__KeyPrefix`, environment label, and assigned identity configured as before. Enabled AAC preserves the existing ordering: appsettings defaults, AAC, then local secrets/environment/command-line overrides. Development still permits an absent endpoint. In other environments, missing or invalid required AAC settings fail startup. The enable flag must come from local or deployment configuration because AAC cannot enable its own provider.

Configuration supplied through environment variables is read at service startup and does not require rebuilding the image. Changes to the appsettings files bundled in an image require rebuilding and redeploying that image. Store credentials in Key Vault or local developer secrets rather than Docker build arguments or committed appsettings.

| Smoke/deployment check | Bound |
| --- | --- |
| HTTPS readiness and authorization | 30 attempts per phase, 10-second delays; 10/30-second request timeouts |
| Authenticated requests | `/api/admin/agents` and `/api/admin/tools`; `isSuccess: true`, JSON ≤ 1 MiB; no model/search call |
| Redirects | Rejected to prevent token forwarding |
| Azure deployment / token retrieval | 30 minutes / 30 seconds |

## Bootstrap

Use a privileged bootstrap identity for resources/role assignments. Routine CD must not read secrets or assign roles. The local quality gate deploys nothing.

1. **Foundation:** create the shared registry with `infra/registry.bicep`. Deploy `infra/foundation.bicep` per environment: Container Apps environment, logs, protected/audited RBAC vault, the `host` runtime identity and the four legacy identities. Save `hostIdentityName`, `hostIdentityPrincipalId`, `identityNames`, `identityPrincipalIds`, `vaultName`, `environmentName`, `logAnalyticsWorkspaceId`.
2. **Cosmos:** deploy `infra/cosmos.bicep` in the shared data group. It disables account keys and creates `myaiagent-test` / `myaiagent-prod`, each with 400 RU/s shared throughput. Match EF partitions: `ChatSessions` → `/UserId`, `AgentDefinitions` → `/Id`, `DocumentRecords` → `/IndexName`. Extra throughput/databases can exceed free-tier limits; partition changes need migration.
3. **AAC:** deploy `infra/appconfiguration.bicep` per environment, or harden existing stores. Supply `storeName`, `skuName`, and logging workspace ID. Access keys are disabled; diagnostics enabled; paid tiers add purge protection. **Review costs; two free stores are not guaranteed.** Use nonsecret keys such as `Gateway:PublicChat:AgentId` with `staging` / `production` labels. Labels/prefixes do not isolate access.
4. **Documents:** provide Search (`infra/search.bicep`) and Blob Storage (`AzureBlobs`). Search Free has 50 MB, three indexes, no SLA, and may be removed when idle. Both environments share Search/admin credentials. Verify retrieval after a replica restart.
5. Populate the following secrets in each environment vault with distinct environment values where the provider supports separate keys:

   | Secret | Consumers |
   | --- | --- |
   | `azure-openai-key`, `search-admin-key`, `tavily-api-key` | Host |
   | `mcp-key`, `mcp-rotation-key` | Host |
   | `blob-connection`, `orchestrator-key`, `orchestrator-rotation-key`, `kernel-memory-key`, `kernel-memory-rotation-key` | Legacy apps only |

   Keep active/rotation keys distinct. Create any public-chat signing secret before its grant. **No `cosmos-connection` or AAC connection-string secret:** these use identities.
6. **Runtime grants:** deploy `infra/access.bicep` per environment **after secrets exist**. Supply `stage`, `identityNames`, `hostIdentityName`, `vaultName`, `registryName`/`registryResourceGroup`, `appConfigurationName`/`appConfigurationResourceGroup`, `cosmosAccountName`/`cosmosResourceGroup`, `storageAccountName`/`storageResourceGroup`, `queuePrefix`, optional `documentIntelligenceAccountName`/`documentIntelligenceResourceGroup`, and optional `publicChatJwtVaultEntry`. The host identity receives its five scoped secrets, registry pull, AAC read, Cosmos data access to `ChatSessions`, `AgentDefinitions` and `DocumentRecords`, Storage Blob Data Contributor and Storage Queue Data Contributor on the storage account, and Cognitive Services User on Document Intelligence when named. The same deployment creates every KernelMemory queue and its `-poison` queue under `queuePrefix`, so KEDA can read them while the app is scaled to zero. Search authenticates with `search-admin-key`, so it needs no role. Legacy grants are unchanged. Resource groups must be in the current subscription; allow RBAC propagation.
7. **Developers:** grant only test-container Cosmos data access with `infra/modules/cosmos-access.bicep`, `databaseName=myaiagent-test`, principal ID, and container names. Use `az login` / `CosmosDb:Endpoint`; never grant production access for local tests.
8. **Gateway Entra API:** single tenant, `api.requestedAccessTokenVersion=2`, exposed URI `api://<application-client-id>`, bare client GUID for `ENTRA_AUDIENCE`. Define/assign `Chat.Access` and `Agent.Admin`; deployment identities need `Agent.Admin` for smoke tests. Owners derive from validated `tid`/`oid`.
9. **GitHub Environments:** create `staging` / `production` with separate federated identities bound to `repo:<owner>/<repo>:environment:<stage>`. Staging needs deployment + `AcrPush`; production deployment only. Keep these separate from runtime identities. Set `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` per environment. Apply [repository protections](security.md#repository-controls).

**Search migration:** before deploying this version, create `tavily-api-key` and rerun the privileged `access.bicep` bootstrap to grant McpServer access. Apps inject it as `Tavily__ApiKey`. The old `google-search-key` and `GOOGLE_SEARCH_ENGINE_ID` are no longer used. After old revisions stop, explicitly remove the McpServer identity’s role assignment scoped to `google-search-key`, then retire the old secret. Incremental Bicep deployment does not remove that obsolete grant. No live Azure resources are changed by the code update.

### Migrating the previous shared identity/key setup

1. Provision service identities/grants, set CD variables, and validate access.
2. Remove old vault-wide `Key Vault Secrets User` grants and detach the shared runtime identity. Incremental Bicep does not remove old assignments/identities.
3. After all callers migrate, remove obsolete Cosmos/AAC secrets and revoke keys. Disabling account keys breaks unmigrated callers. No data migration is included.

Set the following GitHub Environment variables in both environments:

| Variable | Purpose |
| --- | --- |
| `RESOURCE_GROUP` | Resource group for that environment |
| `ACR_NAME`, `ACR_RESOURCE_GROUP` | Shared registry name and resource group |
| `APP_ENVIRONMENT_NAME` | Output from `foundation.bicep` |
| `KEY_VAULT_NAME` | Environment vault from foundation |
| `HOST_IDENTITY_NAME` | Host runtime identity from foundation |
| `STORAGE_ACCOUNT_NAME` | Existing storage account for KernelMemory blobs and queues |
| `KM_QUEUE_PREFIX` | Queue prefix, at most 25 lowercase letters, digits and hyphens ending with `-`; different per environment |
| `CUSTOM_DOMAIN_NAME` | Public hostname of the host (also the Orchestrator's trusted MCP origin) |
| `CUSTOM_DOMAIN_CERTIFICATE_NAME` | Managed certificate name in the Container Apps environment (see cutover step a) |
| `LEGACY_MCP_ORIGIN` | Origin of the legacy internal MCP app; stored agent endpoints that use it resolve in process |
| `APP_CONFIG_ENDPOINT` | Environment AAC endpoint; no access key |
| `COSMOS_ENDPOINT` | Shared Cosmos account endpoint; access is scoped by identity |
| `SEARCH_ENDPOINT` | Azure AI Search service endpoint |
| `ENTRA_TENANT_ID`, `ENTRA_AUDIENCE` | Gateway tenant GUID and bare API client ID GUID |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT` | Chat provider settings |
| `AZURE_EMBEDDING_DEPLOYMENT`, `AZURE_TEXT_DEPLOYMENT` | KernelMemory provider settings |

Optional deployment variables: `DOCUMENT_INTELLIGENCE_ENDPOINT` and `DOCUMENT_INTELLIGENCE_TIER` (`F0` or `S0`) switch OCR on with managed-identity auth; `APP_CONFIGURATION_ENABLED` (`true` or `false`, default `false`) enables App Configuration loading.

Optional [public-chat settings](public-chat-api.md) override AAC when nonempty. Empty values are omitted: remove AAC settings to disable an AAC-configured feature. Public chat stays off when neither source configures it. Signing secrets stay in Key Vault.

| Variable | Purpose |
| --- | --- |
| `PUBLIC_CHAT_ISSUER`, `PUBLIC_CHAT_AUDIENCE` | `iss` and `aud` of the tokens your backend issues |
| `PUBLIC_CHAT_JWKS_URI` | HTTPS JWKS endpoint for asymmetric signing keys |
| `PUBLIC_CHAT_SIGNING_KEY_SECRET` | Name of a Key Vault secret holding an HS256 key; use instead of the JWKS URI |
| `PUBLIC_CHAT_AGENT_ID` | Orchestrator agent id that public visitors talk to |
| `PUBLIC_CHAT_ALLOWED_ORIGIN` | Browser origin allowed to call the public API, for example `https://app.example.com`; required once public chat is enabled |

Use the **same** `ACR_NAME` / `ACR_RESOURCE_GROUP` in both environments for digest promotion. Never put secrets in GitHub variables, logs, or committed parameters. Container Apps resolves vault references through runtime identity.

## Operations

- **PR:** quality gate + Bicep compile, without Azure identity.
- **Staging:** after successful `main` CI, smoke checks readiness, anonymous admin 401, and `Agent.Admin` 200 (`/api/admin/tools` exercises MCP in process). Production requires approval.
- **Rollback:** run CD from `main` with a prior successful `release_sha`. The SHA must be on `main`; existing ACR digests are reused. Keep old manifests and verify image compatibility with current settings/infrastructure, especially identity changes. Scripts/infrastructure come from the pinned workflow revision; release source is checked out separately.
- **Failure:** a failed app deployment leaves the healthy single revision serving. Roll back failed production smoke checks; inspect ACA revision/system logs.

## Cutover to the single host

Agents never run these steps. An operator runs them with an identity that may assign roles, and replaces `<...>` values. The host app is `myaiagent-<stage>-host`.

**(a) Bootstrap and DNS (before the first CD).**

1. Deploy `foundation.bicep`, then `access.bicep` (step 6 above) so the host identity, its grants and the queues exist.
2. Create the app once without a certificate: `az deployment group create --resource-group <rg> --template-file infra/monolith.bicep --parameters <all monolith parameters> customDomainCertificateName=''`. The domain is added with binding `Disabled`.
3. Read the app's default FQDN and domain verification id: `az containerapp show -g <rg> -n myaiagent-<stage>-host --query "{fqdn:properties.configuration.ingress.fqdn,verification:properties.customDomainVerificationId}"`.
4. At the DNS provider create a TXT record `asuid.<custom-domain>` with the verification id and a CNAME record `<custom-domain>` pointing to the app FQDN. Wait for propagation.
5. Bind and issue the managed certificate: `az containerapp hostname bind -g <rg> -n myaiagent-<stage>-host --environment <environment> --hostname <custom-domain> --validation-method CNAME`.
6. Read the certificate name with `az containerapp env certificate list -g <rg> -n <environment> --managed-certificates-only --query "[].name"`, then set it as `CUSTOM_DOMAIN_CERTIFICATE_NAME` in the GitHub Environment together with the other new variables above. Later deployments keep the binding.

**(b)** Merge. CD deploys the host next to the legacy apps, which keep running until step (d).

**(c) Wake-from-zero check (staging first; it must pass before production is approved, because `minReplicas: 0` is set for both stages).** An HTTP request wakes the app through the HTTP scale rule, so it cannot prove the queue rules. Test the queue path on its own:
1. Wait until `az containerapp replica list -g <rg> -n myaiagent-<stage>-host` is empty (after the 300-second cooldown). Send no HTTP traffic to the app.
2. Put a probe message on the first step queue: `az storage message put --auth-mode login --account-name <storageAccountName> --queue-name <queuePrefix>extract --content probe`.
3. Confirm a replica starts without inbound HTTP (KEDA polls every 30 seconds, so allow about a minute), then check the app's system logs for KEDA scaler or identity authentication errors.
4. Remove the probe from `<queuePrefix>extract-poison` (the handler cannot parse it and moves it there after retries) and confirm the other poison queues (`<queuePrefix><step>-poison`) are empty. They never wake the app and need an alert or a manual look.
5. Upload a document through the Gateway and confirm it becomes ready. This also confirms the SDK queue names (underscore steps such as `gen_embeddings` become hyphenated queue names) match the queues created by `access.bicep`.
Behavior change: with Distributed ingestion `POST /api/admin/documents` returns `accepted` once the document is queued, so an unsupported or oversized document is no longer rejected synchronously; it ends in a poison queue after retries. The first chat or SSE request after idle is also a cold start.

**(d) Stop the legacy apps (explicit authorization required).** Clients must already use the custom domain.

```bash
for service in gateway orchestrator kernelmemory mcpserver; do
  az containerapp stop --resource-group <rg> --name myaiagent-<stage>-$service
done
```

**(e) Rollback.** Start the four legacy apps again: `az containerapp start --resource-group <rg> --name myaiagent-<stage>-<service>` for each, and point clients back to the Gateway FQDN. Messages left in the host queues wait until the host returns; stop the host with `az containerapp stop` first if both must not consume. For an image regression only, run CD with a prior `release_sha`.

Incremental deployment never removes the legacy apps, and CD never redeploys them.

### Renamed resources

| Resource | Current name | Previous name |
| --- | --- | --- |
| Container app | `myaiagent-<stage>-<service>` | Gateway: `myaia-<stage>-mainsubsys` (`MainSubSys`) |
| Image repository | `myaiagent-<service>` | `myaiaagent-<service>` |

Renamed apps get new FQDNs; repoint clients before manually deleting old apps. Pre-rename rollback images are absent under new repository names. Re-running foundation with a new prefix also creates duplicate logs/environment/identity/vault resources, with an empty vault. Retain existing foundation names in GitHub variables unless rebuilding intentionally.

### Service access and verification

- The host is the only ingress and mounts no Orchestrator, KernelMemory or MCP HTTP route (including `/mcp`). Provision keys/grants before rollout. See [security](security.md#mcp-service-access) for scope and rotation.
- Orchestrator reaches MCP in process through the custom-domain origin; `Host__Mcp__TrustedAliases__0` (`LEGACY_MCP_ORIGIN`) keeps stored legacy endpoints working. Update stored localhost agent endpoints to the custom-domain origin, optionally `/mcp`.
- External MCP is blocked unless approved in `McpServer:AllowedExternalOrigins`. Use AAC entries such as `Orchestrator:McpServer:AllowedExternalOrigins:0` with the environment label, or `McpServer__AllowedExternalOrigins__0`. Restart Orchestrator. Existing agents are not rewritten; see [outbound policy](security.md#outbound-destination-policy).
- First-party MCP permits internal addresses. External MCP and Tavily connections reject private, metadata, special-purpose, and mixed DNS answers. Add network egress restrictions where needed.
- Health/readiness reports process startup, not OpenAI/Cosmos/Blob/Tavily health. Smoke tests exercise Orchestrator and MCP discovery; add dependency diagnostics as needed.
- Validate document sizes/durations against ACA ingress limits in staging. Production and multi-replica behavior still need live validation.
