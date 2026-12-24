/**
 * MyAIAgent | Azure Infrastructure
 *
 * Grants one identity blob and queue data access on a storage account and creates the KernelMemory queues KEDA watches.
 */

targetScope = 'resourceGroup'

param storageAccountName string
param principalId string
@description('Queue prefix; KernelMemory step queues and their poison queues are created under it.')
param queuePrefix string

var queueSteps = loadJsonContent('../../src/Services/KernelMemory/MyAIAgent.KernelMemory.Infrastructure/Configuration/kernel-memory-queues.json')
var queueNames = flatten(map(queueSteps, step => ['${queuePrefix}${step}', '${queuePrefix}${step}-poison']))

resource account 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: storageAccountName }
resource queueService 'Microsoft.Storage/storageAccounts/queueServices@2023-05-01' existing = {
  parent: account
  name: 'default'
}

// KEDA cannot read a queue that does not exist yet, so a scaled-to-zero app would never wake without these.
resource queues 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' = [for name in queueNames: {
  parent: queueService
  name: name
}]

resource blobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, principalId, 'blob-data-contributor')
  scope: account
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
    principalId: principalId
    principalType: 'ServicePrincipal'
  }
}

resource queueContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, principalId, 'queue-data-contributor')
  scope: account
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '974c5e8b-45b9-4653-ba55-5f855dd0fb88')
    principalId: principalId
    principalType: 'ServicePrincipal'
  }
}
