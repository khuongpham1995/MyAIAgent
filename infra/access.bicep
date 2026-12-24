/**
 * MyAIAgent | Azure Infrastructure
 *
 * Assigns service-specific registry, configuration, secret, and Cosmos permissions after privileged bootstrap.
 */

targetScope = 'resourceGroup'

@allowed(['staging', 'production'])
param stage string
param identityNames object
param vaultName string
param registryName string
param registryResourceGroup string
param appConfigurationName string
param appConfigurationResourceGroup string
param cosmosAccountName string
param cosmosResourceGroup string
param publicChatJwtVaultEntry string = ''
@description('Host runtime identity from foundation.bicep.')
param hostIdentityName string
@description('Storage account that holds KernelMemory blobs and queues.')
param storageAccountName string
param storageResourceGroup string
@minLength(2)
@maxLength(25)
@description('KernelMemory queue prefix used by the host; lowercase, digits, hyphens, ending with a hyphen.')
param queuePrefix string
@description('Document Intelligence account for OCR; leave empty when OCR is off.')
param documentIntelligenceAccountName string = ''
param documentIntelligenceResourceGroup string = resourceGroup().name

// Bootstrap this after populating secrets; the deployment identity used by CD cannot grant roles.
var services = [
  { identityName: identityNames.gateway, secrets: concat(['orchestrator-key', 'kernel-memory-key', 'mcp-key'], empty(publicChatJwtVaultEntry) ? [] : [publicChatJwtVaultEntry]) }
  { identityName: identityNames.orchestrator, secrets: ['azure-openai-key', 'orchestrator-key', 'orchestrator-rotation-key', 'mcp-key'] }
  { identityName: identityNames.kernelmemory, secrets: ['azure-openai-key', 'blob-connection', 'search-admin-key', 'kernel-memory-key', 'kernel-memory-rotation-key'] }
  { identityName: identityNames.mcpserver, secrets: ['tavily-api-key', 'mcp-key', 'mcp-rotation-key'] }
]
resource identities 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = [for service in services: { name: service.identityName }]
var secretGrants = flatten(map(range(0, length(services)), index => map(services[index].secrets, secret => { index: index, secret: secret })))
module secrets 'modules/secret-access.bicep' = [for grant in secretGrants: {
  name: 'secret-${grant.index}-${uniqueString(grant.secret)}'
  params: {
    vaultName: vaultName
    secretName: grant.secret
    principalId: identities[grant.index].properties.principalId
  }
}]
module registry 'modules/registry-access.bicep' = [for (service, index) in services: {
  name: 'registry-${index}'
  scope: resourceGroup(registryResourceGroup)
  params: { registryName: registryName, principalId: identities[index].properties.principalId }
}]
module configuration 'modules/configuration-access.bicep' = [for (service, index) in services: {
  name: 'configuration-${index}'
  scope: resourceGroup(appConfigurationResourceGroup)
  params: { storeName: appConfigurationName, principalId: identities[index].properties.principalId }
}]
var dataServices = [
  { index: 1, containers: ['ChatSessions', 'AgentDefinitions'] }
  { index: 2, containers: ['DocumentRecords'] }
]
module cosmos 'modules/cosmos-access.bicep' = [for service in dataServices: {
  name: 'cosmos-${service.index}'
  scope: resourceGroup(cosmosResourceGroup)
  params: {
    accountName: cosmosAccountName
    principalId: identities[service.index].properties.principalId
    databaseName: stage == 'production' ? 'myaiagent-prod' : 'myaiagent-test'
    containerNames: service.containers
  }
}]

// The single host identity replaces the four service identities above. Its grants are the union of theirs,
// minus the secrets only the retired HTTP hops needed.
var hostSecrets = concat(['azure-openai-key', 'search-admin-key', 'tavily-api-key', 'mcp-key', 'mcp-rotation-key'],
  empty(publicChatJwtVaultEntry) ? [] : [publicChatJwtVaultEntry])
resource hostIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = { name: hostIdentityName }
module hostSecretAccess 'modules/secret-access.bicep' = [for secret in hostSecrets: {
  name: 'host-secret-${uniqueString(secret)}'
  params: { vaultName: vaultName, secretName: secret, principalId: hostIdentity.properties.principalId }
}]
module hostRegistry 'modules/registry-access.bicep' = {
  name: 'host-registry'
  scope: resourceGroup(registryResourceGroup)
  params: { registryName: registryName, principalId: hostIdentity.properties.principalId }
}
module hostConfiguration 'modules/configuration-access.bicep' = {
  name: 'host-configuration'
  scope: resourceGroup(appConfigurationResourceGroup)
  params: { storeName: appConfigurationName, principalId: hostIdentity.properties.principalId }
}
module hostCosmos 'modules/cosmos-access.bicep' = {
  name: 'host-cosmos'
  scope: resourceGroup(cosmosResourceGroup)
  params: {
    accountName: cosmosAccountName
    principalId: hostIdentity.properties.principalId
    databaseName: stage == 'production' ? 'myaiagent-prod' : 'myaiagent-test'
    containerNames: ['ChatSessions', 'AgentDefinitions', 'DocumentRecords']
  }
}
module hostStorage 'modules/storage-access.bicep' = {
  name: 'host-storage'
  scope: resourceGroup(storageResourceGroup)
  params: { storageAccountName: storageAccountName, principalId: hostIdentity.properties.principalId, queuePrefix: queuePrefix }
}
module hostOcr 'modules/document-intelligence-access.bicep' = if (!empty(documentIntelligenceAccountName)) {
  name: 'host-ocr'
  scope: resourceGroup(documentIntelligenceResourceGroup)
  params: { accountName: documentIntelligenceAccountName, principalId: hostIdentity.properties.principalId }
}
