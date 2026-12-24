/**
 * MyAIAgent | Azure Infrastructure
 *
 * Grants one identity Cognitive Services User access to an existing Document Intelligence account.
 */

targetScope = 'resourceGroup'

param accountName string
param principalId string

resource account 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = { name: accountName }
resource user 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, principalId, 'cognitive-services-user')
  scope: account
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'a97b65f3-24c7-4388-baec-2e87135dc908')
    principalId: principalId
    principalType: 'ServicePrincipal'
  }
}
