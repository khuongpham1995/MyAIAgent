/**
 * MyAIAgent | Deployment Tooling
 *
 * Validates deployment inputs and invokes the Bicep-based single-host Container App deployment with structured parameters.
 */

import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runProcess, type ProcessRunner } from '../security/process.ts';
import { gatewayHostname, requiredEnvironment, UsageError } from './cli.ts';

const requiredSettings = {
  registryName: 'ACR_NAME', registryResourceGroup: 'ACR_RESOURCE_GROUP', environmentName: 'APP_ENVIRONMENT_NAME',
  vaultName: 'KEY_VAULT_NAME', appConfigurationEndpoint: 'APP_CONFIG_ENDPOINT', cosmosEndpoint: 'COSMOS_ENDPOINT',
  tenantId: 'ENTRA_TENANT_ID', audience: 'ENTRA_AUDIENCE', azureOpenAiEndpoint: 'AZURE_OPENAI_ENDPOINT',
  azureOpenAiDeployment: 'AZURE_OPENAI_DEPLOYMENT', azureEmbeddingDeployment: 'AZURE_EMBEDDING_DEPLOYMENT',
  azureTextDeployment: 'AZURE_TEXT_DEPLOYMENT', searchEndpoint: 'SEARCH_ENDPOINT', hostIdentityName: 'HOST_IDENTITY_NAME',
  storageAccountName: 'STORAGE_ACCOUNT_NAME', queuePrefix: 'KM_QUEUE_PREFIX', customDomainName: 'CUSTOM_DOMAIN_NAME',
  customDomainCertificateName: 'CUSTOM_DOMAIN_CERTIFICATE_NAME', legacyMcpOrigin: 'LEGACY_MCP_ORIGIN',
} as const;
const optionalSettings = {
  publicChatIssuer: 'PUBLIC_CHAT_ISSUER', publicChatAudience: 'PUBLIC_CHAT_AUDIENCE', publicChatJwksUri: 'PUBLIC_CHAT_JWKS_URI',
  publicChatJwtVaultEntry: 'PUBLIC_CHAT_SIGNING_KEY_SECRET', publicChatAgentId: 'PUBLIC_CHAT_AGENT_ID',
  publicChatAllowedOrigin: 'PUBLIC_CHAT_ALLOWED_ORIGIN', documentIntelligenceEndpoint: 'DOCUMENT_INTELLIGENCE_ENDPOINT',
} as const;
// Omitted when unset so the Bicep default applies; an empty value would fail its allowed-value check.
const omittedWhenEmptySettings = { documentIntelligenceTier: 'DOCUMENT_INTELLIGENCE_TIER' } as const;
const booleanSettings = {
  enableGatewayDocumentation: 'GATEWAY_DOCUMENTATION_ENABLED', appConfigurationEnabled: 'APP_CONFIGURATION_ENABLED',
} as const;

export function deployContainerApps(args: string[], { env = process.env, run = runProcess }:
  { env?: NodeJS.ProcessEnv; run?: ProcessRunner } = {}): string {
  const [stage, host] = args;
  if (args.length !== 2 || !['staging', 'production'].includes(stage) || args.some(value => !value)) {
    throw new UsageError('Usage: npm run deploy:aca -- staging|production <host-image>');
  }
  const resourceGroup = requiredEnvironment(env, 'RESOURCE_GROUP');
  const parameters: Record<string, { value: string | boolean }> = {
    stage: { value: stage }, imageHost: { value: host },
  };
  for (const [parameter, name] of Object.entries(requiredSettings)) parameters[parameter] = { value: requiredEnvironment(env, name) };
  for (const [parameter, name] of Object.entries(optionalSettings)) parameters[parameter] = { value: env[name] ?? '' };
  for (const [parameter, name] of Object.entries(omittedWhenEmptySettings)) {
    if (env[name]) parameters[parameter] = { value: env[name] };
  }
  for (const [parameter, name] of Object.entries(booleanSettings)) {
    const setting = env[name];
    if (setting === undefined) continue;
    if (setting !== 'true' && setting !== 'false') throw new UsageError(`${name} must be true or false.`);
    parameters[parameter] = { value: setting === 'true' };
  }
  const temporary = mkdtempSync(join(tmpdir(), 'myaiagent-deployment-'));
  try {
    const file = join(temporary, 'parameters.json');
    writeFileSync(file, JSON.stringify(parameters), { mode: 0o600 });
    const result = run('az', ['deployment', 'group', 'create', '--only-show-errors',
      '--name', `myaiagent-${stage}-${env.GITHUB_RUN_ID || 'local'}`, '--resource-group', resourceGroup,
      '--template-file', 'infra/monolith.bicep', '--parameters', `@${file}`,
      '--query', 'properties.outputs.hostFqdn.value', '--output', 'tsv'],
    { env, encoding: 'utf8', shell: false, timeout: 30 * 60_000, maxBuffer: 1024 * 1024 });
    if (result.status !== 0 || result.error || result.signal) {
      throw new Error('Azure deployment failed; inspect the deployment in Azure. No command output was printed.');
    }
    let fqdn: string;
    try {
      fqdn = gatewayHostname(result.stdout?.toString().trim() ?? '');
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      throw new Error('Azure deployment returned an invalid gateway hostname.');
    }
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `fqdn=${fqdn}\n`);
    return fqdn;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(deployContainerApps(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Deployment failed.');
    process.exitCode = error instanceof UsageError ? 2 : 1;
  }
}
