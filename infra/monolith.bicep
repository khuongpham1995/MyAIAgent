/**
 * MyAIAgent | Azure Infrastructure
 *
 * Deploys the single modular-monolith Container App with one identity, queue-driven scale rules, and a custom domain.
 */

targetScope = 'resourceGroup'

@allowed(['staging', 'production'])
param stage string
param registryName string
param registryResourceGroup string
param environmentName string
param vaultName string
@description('Existing user-assigned identity from foundation.bicep (host runtime).')
param hostIdentityName string
param appConfigurationEndpoint string
@description('Opt-in: nonempty AAC settings are loaded only when this is true.')
param appConfigurationEnabled bool = false
param cosmosEndpoint string
param imageHost string
param tenantId string
param audience string
param azureOpenAiEndpoint string
param azureOpenAiDeployment string
param azureEmbeddingDeployment string
param azureTextDeployment string
// Endpoint of the Azure AI Search service from search.bicep (https://<name>.search.windows.net).
param searchEndpoint string
@description('Existing storage account that holds KernelMemory blobs and queues.')
param storageAccountName string
@minLength(2)
@maxLength(25)
@description('KernelMemory queue prefix: lowercase letters, digits and hyphens, ending with a hyphen. Differs per stage.')
param queuePrefix string
@description('Public hostname served by the host. Required; no default.')
param customDomainName string
@description('Name of the Container Apps managed certificate for customDomainName. Empty only during the first bootstrap deployment, before the certificate exists.')
param customDomainCertificateName string
@description('Origin of the legacy internal MCP app. Stored agent endpoints that use it are trusted as aliases of this host.')
param legacyMcpOrigin string
// Optional Document Intelligence OCR; leave the endpoint empty to keep OCR off.
param documentIntelligenceEndpoint string = ''
@allowed(['F0', 'S0'])
param documentIntelligenceTier string = 'F0'
// Nonempty values override AAC; otherwise public chat can be configured through AAC.
param publicChatIssuer string = ''
param publicChatAudience string = ''
param publicChatJwksUri string = ''
// Name of a Key Vault secret holding an HS256 key; leave empty when publicChatJwksUri is used instead.
param publicChatJwtVaultEntry string = ''
param publicChatAgentId string = ''
param publicChatAllowedOrigin string = ''
param enableGatewayDocumentation bool = false
param location string = resourceGroup().location

var prefix = 'myaiagent-${stage}'
var hostName = '${prefix}-host'
// Staging uses the test database and index, production the prod ones (see cosmos.bicep and search.bicep).
var dataName = stage == 'production' ? 'myaiagent-prod' : 'myaiagent-test'
var hasCustomDomainCertificate = !empty(customDomainCertificateName)
var hasOcr = !empty(documentIntelligenceEndpoint)
var hasPublicChatSigningKey = !empty(publicChatJwtVaultEntry)

// One generated list feeds the queue rules here and the queue creation in access.bicep. Only the main step
// queues scale the app: a poison queue is a dead-letter store for operators, and counting it would keep the
// replica awake on messages that never succeed.
var queueSteps = loadJsonContent('../src/Services/KernelMemory/MyAIAgent.KernelMemory.Infrastructure/Configuration/kernel-memory-queues.json')

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
  scope: resourceGroup(registryResourceGroup)
}

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: environmentName
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: vaultName
}

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: hostIdentityName
}

resource certificate 'Microsoft.App/managedEnvironments/managedCertificates@2024-03-01' existing = if (hasCustomDomainCertificate) {
  parent: environment
  name: customDomainCertificateName
}

var secrets = concat([
  { name: 'azure-openai-key', vaultSecret: 'azure-openai-key' }
  { name: 'search-admin-key', vaultSecret: 'search-admin-key' }
  { name: 'tavily-api-key', vaultSecret: 'tavily-api-key' }
  { name: 'mcp-key', vaultSecret: 'mcp-key' }
  { name: 'mcp-rotation-key', vaultSecret: 'mcp-rotation-key' }
], hasPublicChatSigningKey ? [
  { name: 'public-chat-signing-key', vaultSecret: publicChatJwtVaultEntry }
] : [])

var queueEnv = 'KernelMemory__KernelMemory__Services__AzureQueues'
var blobEnv = 'KernelMemory__KernelMemory__Services__AzureBlobs'
var publicChatSettings = filter([
  { name: 'Gateway__PublicChat__Jwt__Issuer', value: publicChatIssuer }
  { name: 'Gateway__PublicChat__Jwt__Audience', value: publicChatAudience }
  { name: 'Gateway__PublicChat__Jwt__JwksUri', value: publicChatJwksUri }
  { name: 'Gateway__PublicChat__AgentId', value: publicChatAgentId }
  { name: 'Gateway__PublicChat__AllowedOrigins__0', value: publicChatAllowedOrigin }
], setting => !empty(setting.value))
var ocrSettings = hasOcr ? [
  { name: 'KernelMemory__KernelMemory__Ocr__Enabled', value: 'true' }
  { name: 'KernelMemory__KernelMemory__Ocr__Tier', value: documentIntelligenceTier }
  { name: 'KernelMemory__KernelMemory__Ocr__Endpoint', value: documentIntelligenceEndpoint }
  { name: 'KernelMemory__KernelMemory__Ocr__Auth', value: 'ManagedIdentity' }
  { name: 'KernelMemory__KernelMemory__Ocr__ClientId', value: identity.properties.clientId }
] : []

var env = concat([
  { name: 'ASPNETCORE_ENVIRONMENT', value: 'Production' }
  { name: 'AzureIdentity__ClientId', value: identity.properties.clientId }
  { name: 'AppConfiguration__Enabled', value: string(appConfigurationEnabled) }
  { name: 'AppConfiguration__Endpoint', value: appConfigurationEndpoint }
  { name: 'AppConfiguration__Label', value: stage }
  { name: 'Host__Mcp__TrustedAliases__0', value: legacyMcpOrigin }
  // Gateway
  { name: 'Gateway__Authentication__TenantId', value: tenantId }
  { name: 'Gateway__Authentication__Audience', value: audience }
  { name: 'Gateway__Documentation__Enabled', value: string(enableGatewayDocumentation) }
  // The Container Apps ingress is the only way in, so its X-Forwarded-For entry identifies the client.
  { name: 'Gateway__PublicChat__TrustForwardedHeaders', value: 'true' }
  // Orchestrator
  { name: 'Orchestrator__CosmosDb__Endpoint', value: cosmosEndpoint }
  { name: 'Orchestrator__CosmosDb__DatabaseName', value: dataName }
  { name: 'Orchestrator__ServiceAuthorization__Enabled', value: 'true' }
  { name: 'Orchestrator__AiProvider__Type', value: 'AzureOpenAI' }
  { name: 'Orchestrator__AzureOpenAI__Endpoint', value: azureOpenAiEndpoint }
  { name: 'Orchestrator__AzureOpenAI__DeploymentName', value: azureOpenAiDeployment }
  { name: 'Orchestrator__AzureOpenAI__ApiKey', secretRef: 'azure-openai-key' }
  // The in-process MCP transport treats the public origin as a trusted alias of this host.
  { name: 'Orchestrator__McpServer__BaseUrl', value: 'https://${customDomainName}' }
  { name: 'Orchestrator__McpServer__AccessKey', secretRef: 'mcp-key' }
  // KernelMemory
  { name: 'KernelMemory__CosmosDb__Endpoint', value: cosmosEndpoint }
  { name: 'KernelMemory__CosmosDb__DatabaseName', value: dataName }
  { name: 'KernelMemory__KernelMemory__DocumentStorageType', value: 'AzureBlobs' }
  { name: 'KernelMemory__KernelMemory__DefaultIndexName', value: dataName }
  { name: 'KernelMemory__KernelMemory__Service__RunHandlers', value: 'true' }
  { name: 'KernelMemory__KernelMemory__DataIngestion__OrchestrationType', value: 'Distributed' }
  { name: '${queueEnv}__Account', value: storageAccountName }
  { name: '${queueEnv}__QueuePrefix', value: queuePrefix }
  { name: '${queueEnv}__Auth', value: 'AzureIdentity' }
  { name: '${blobEnv}__Account', value: storageAccountName }
  { name: '${blobEnv}__Auth', value: 'AzureIdentity' }
  { name: 'KernelMemory__KernelMemory__Services__AzureAISearch__Endpoint', value: searchEndpoint }
  { name: 'KernelMemory__KernelMemory__Services__AzureAISearch__APIKey', secretRef: 'search-admin-key' }
  { name: 'KernelMemory__KernelMemory__Services__AzureOpenAIEmbedding__Endpoint', value: azureOpenAiEndpoint }
  { name: 'KernelMemory__KernelMemory__Services__AzureOpenAIEmbedding__Deployment', value: azureEmbeddingDeployment }
  { name: 'KernelMemory__KernelMemory__Services__AzureOpenAIEmbedding__APIKey', secretRef: 'azure-openai-key' }
  { name: 'KernelMemory__KernelMemory__Services__AzureOpenAIText__Endpoint', value: azureOpenAiEndpoint }
  { name: 'KernelMemory__KernelMemory__Services__AzureOpenAIText__Deployment', value: azureTextDeployment }
  { name: 'KernelMemory__KernelMemory__Services__AzureOpenAIText__APIKey', secretRef: 'azure-openai-key' }
  // McpServer (tools run in-process; the HTTP routes are not mounted)
  { name: 'McpServer__Tavily__ApiKey', secretRef: 'tavily-api-key' }
  { name: 'McpServer__ServiceAuthorization__Enabled', value: 'true' }
  { name: 'McpServer__ServiceAuthorization__AccessKey1', secretRef: 'mcp-key' }
  { name: 'McpServer__ServiceAuthorization__AccessKey2', secretRef: 'mcp-rotation-key' }
], publicChatSettings, hasPublicChatSigningKey ? [
  { name: 'Gateway__PublicChat__Jwt__SigningKey', secretRef: 'public-chat-signing-key' }
] : [], ocrSettings)

var queueRules = [for step in queueSteps: {
  name: 'queue-${step}'
  azureQueue: {
    accountName: storageAccountName
    queueName: '${queuePrefix}${step}'
    queueLength: 1
    identity: identity.id
  }
}]

resource host 'Microsoft.App/containerApps@2024-10-02-preview' = {
  name: hostName
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    managedEnvironmentId: environment.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        customDomains: [
          hasCustomDomainCertificate ? {
            name: customDomainName
            bindingType: 'SniEnabled'
            certificateId: certificate.id
          } : {
            name: customDomainName
            bindingType: 'Disabled'
          }
        ]
      }
      registries: [
        {
          server: registry.properties.loginServer
          identity: identity.id
        }
      ]
      secrets: [for secret in secrets: {
        name: secret.name
        keyVaultUrl: '${vault.properties.vaultUri}secrets/${secret.vaultSecret}'
        identity: identity.id
      }]
    }
    template: {
      // Long enough for an in-flight indexing step to finish before the replica is removed.
      terminationGracePeriodSeconds: 600
      containers: [
        {
          name: hostName
          image: imageHost
          resources: {
            cpu: json('1.5')
            memory: '3Gi'
          }
          env: env
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health/live', port: 8080 }
              periodSeconds: 5
              failureThreshold: 24
            }
            {
              type: 'Liveness'
              httpGet: { path: '/health/live', port: 8080 }
              periodSeconds: 10
              failureThreshold: 3
            }
            {
              type: 'Readiness'
              httpGet: { path: '/health/ready', port: 8080 }
              periodSeconds: 5
              failureThreshold: 12
            }
          ]
        }
      ]
      scale: {
        // One replica only: the rate limiter and MCP sessions are in memory.
        minReplicas: 0
        maxReplicas: 1
        cooldownPeriod: 300
        pollingInterval: 30
        rules: concat([
          {
            name: 'http'
            http: { metadata: { concurrentRequests: '20' } }
          }
        ], queueRules)
      }
    }
  }
}

output hostFqdn string = host.properties.configuration.ingress.fqdn
