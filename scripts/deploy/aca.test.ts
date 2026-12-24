/**
 * MyAIAgent | Deployment Tooling · Tests
 *
 * Checks deployment argument validation, safe parameter encoding, and cleanup using a simulated Azure CLI.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { deployContainerApps } from './aca.ts';
import { UsageError } from './cli.ts';

function configuration(): NodeJS.ProcessEnv {
  return Object.fromEntries(['RESOURCE_GROUP', 'ACR_NAME', 'ACR_RESOURCE_GROUP', 'APP_ENVIRONMENT_NAME', 'KEY_VAULT_NAME',
    'HOST_IDENTITY_NAME', 'STORAGE_ACCOUNT_NAME', 'KM_QUEUE_PREFIX', 'CUSTOM_DOMAIN_NAME', 'CUSTOM_DOMAIN_CERTIFICATE_NAME',
    'LEGACY_MCP_ORIGIN',
    'APP_CONFIG_ENDPOINT', 'COSMOS_ENDPOINT', 'ENTRA_TENANT_ID', 'ENTRA_AUDIENCE', 'AZURE_OPENAI_ENDPOINT',
    'AZURE_OPENAI_DEPLOYMENT', 'AZURE_EMBEDDING_DEPLOYMENT', 'AZURE_TEXT_DEPLOYMENT', 'SEARCH_ENDPOINT']
    .map(name => [name, 'example']));
}

test('deployment encodes identity parameters as JSON without interpreting shell characters', t => {
  // Arrange
  const root = mkdtempSync(join(tmpdir(), 'myaiagent-deploy-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, 'tools');
  mkdirSync(tools);
  const captured = join(root, 'parameters.json');
  const fakeAzure = join(tools, 'az');
  writeFileSync(fakeAzure, `#!/usr/bin/env node
const fs = require('node:fs');
const parameters = process.argv.find(value => value.startsWith('@'));
if (!parameters) process.exit(1);
fs.writeFileSync(process.env.CAPTURED_PARAMETERS, fs.readFileSync(parameters.slice(1)));
fs.writeFileSync(process.env.CAPTURED_PATH, parameters.slice(1));
console.log('example.test');
`);
  chmodSync(fakeAzure, 0o700);
  const output = join(root, 'github-output');
  const capturedPath = join(root, 'parameter-path');
  const env: NodeJS.ProcessEnv = { ...configuration(), PATH: tools + delimiter + process.env.PATH, CAPTURED_PARAMETERS: captured,
    CAPTURED_PATH: capturedPath, GITHUB_OUTPUT: output };
  env.HOST_IDENTITY_NAME = 'host with "quotes" and $(text)\nsecond `line`';

  // Act
  const result = spawnSync(process.execPath, ['--import', 'tsx', resolve('scripts/deploy/aca.ts'), 'staging', 'host'],
    { env, encoding: 'utf8', shell: false });

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'example.test');
  const parameters = JSON.parse(readFileSync(captured, 'utf8'));
  assert.deepEqual(parameters.hostIdentityName, { value: env.HOST_IDENTITY_NAME });
  assert.equal(Object.hasOwn(parameters, 'identityNames'), false);
  assert.equal(Object.hasOwn(parameters, 'googleSearchEngineId'), false);
  assert.deepEqual(parameters.stage, { value: 'staging' });
  assert.deepEqual(parameters.imageHost, { value: 'host' });
  for (const legacy of ['imageGateway', 'imageOrchestrator', 'imageKernelMemory', 'imageMcp']) {
    assert.equal(Object.hasOwn(parameters, legacy), false);
  }
  assert.deepEqual(parameters.customDomainName, { value: 'example' });
  assert.equal(Object.hasOwn(parameters, 'documentIntelligenceTier'), false);
  assert.deepEqual(parameters.publicChatIssuer, { value: '' });
  assert.equal(readFileSync(output, 'utf8'), 'fqdn=example.test\n');
  assert.equal(existsSync(readFileSync(capturedPath, 'utf8')), false);
});

test('invalid deployment arguments and missing configuration never invoke Azure', () => {
  // Arrange
  const run = () => { assert.fail('Azure must not run'); };

  // Act & Assert
  assert.throws(() => deployContainerApps(['invalid', 'a'], { env: {}, run }), /Usage:/);
  assert.throws(() => deployContainerApps(['staging', 'a'], { env: {}, run }), /RESOURCE_GROUP is required/);
  assert.throws(() => deployContainerApps(['staging', 'a', 'b', 'c', 'd'], { env: configuration(), run }), /Usage:/);
});

test('deployContainerApps_WhenCustomDomainIsMissing_ShouldFailBeforeAzure', () => {
  // Arrange
  const env = configuration();
  delete env.CUSTOM_DOMAIN_NAME;
  const run = () => { assert.fail('Azure must not run'); };

  // Act & Assert
  assert.throws(() => deployContainerApps(['staging', 'a'], { env, run }), /CUSTOM_DOMAIN_NAME is required/);
});

test('deployContainerApps_WhenDeploying_ShouldUseTheMonolithTemplateAndNeverTheLegacyApps', () => {
  // Arrange
  let arguments_: string[] = [];

  // Act
  deployContainerApps(['staging', 'a'], { env: configuration(), run(_command, args) {
    arguments_ = args;
    return { status: 0, stdout: 'example.test' };
  } });

  // Assert
  assert.equal(arguments_[arguments_.indexOf('--template-file') + 1], 'infra/monolith.bicep');
  assert.equal(arguments_[arguments_.indexOf('--query') + 1], 'properties.outputs.hostFqdn.value');
});

test('deployContainerApps_WhenOptionalSettingsAreSet_ShouldSerializeThem', () => {
  // Arrange
  const env = { ...configuration(), DOCUMENT_INTELLIGENCE_ENDPOINT: 'https://ocr.example.test/',
    DOCUMENT_INTELLIGENCE_TIER: 'S0', APP_CONFIGURATION_ENABLED: 'true' };
  let parameters: Record<string, unknown> = {};

  // Act
  deployContainerApps(['staging', 'a'], { env, run(_command, args) {
    parameters = JSON.parse(readFileSync(args.find(value => value.startsWith('@'))!.slice(1), 'utf8'));
    return { status: 0, stdout: 'example.test' };
  } });

  // Assert
  assert.deepEqual(parameters.documentIntelligenceEndpoint, { value: 'https://ocr.example.test/' });
  assert.deepEqual(parameters.documentIntelligenceTier, { value: 'S0' });
  assert.deepEqual(parameters.appConfigurationEnabled, { value: true });
});

test('deployContainerApps_WhenDocumentationSettingIsOmitted_ShouldUseBicepDefault', () => {
  // Arrange
  const env = configuration();
  let parameters: Record<string, unknown> = {};

  // Act
  deployContainerApps(['staging', 'a'], { env, run(_command, args) {
    parameters = JSON.parse(readFileSync(args.find(value => value.startsWith('@'))!.slice(1), 'utf8'));
    return { status: 0, stdout: 'example.test' };
  } });

  // Assert
  assert.equal(Object.hasOwn(parameters, 'enableGatewayDocumentation'), false);
});

test('deployContainerApps_WhenDocumentationSettingIsExplicit_ShouldSerializeBoolean', () => {
  for (const [setting, expected] of [['true', true], ['false', false]] as const) {
    // Arrange
    const env = { ...configuration(), GATEWAY_DOCUMENTATION_ENABLED: setting };
    let parameters: Record<string, unknown> = {};

    // Act
    deployContainerApps(['staging', 'a'], { env, run(_command, args) {
      parameters = JSON.parse(readFileSync(args.find(value => value.startsWith('@'))!.slice(1), 'utf8'));
      return { status: 0, stdout: 'example.test' };
    } });

    // Assert
    assert.deepEqual(parameters.enableGatewayDocumentation, { value: expected });
  }
});

test('deployContainerApps_WhenDocumentationSettingIsInvalid_ShouldFailBeforeAzure', () => {
  for (const invalid of ['TRUE', '', ' true ', '1']) {
    // Arrange
    const env = { ...configuration(), GATEWAY_DOCUMENTATION_ENABLED: invalid };
    let azureInvoked = false;
    let caughtError: unknown;

    // Act
    try {
      deployContainerApps(['staging', 'a'], { env, run: () => {
        azureInvoked = true;
        return { status: 0, stdout: 'example.test' };
      } });
    } catch (error) {
      caughtError = error;
    }

    // Assert
    assert.equal(azureInvoked, false);
    assert.ok(caughtError instanceof UsageError);
    assert.match(caughtError.message, /GATEWAY_DOCUMENTATION_ENABLED/);
  }
});

test('deployment CLI rejects missing arguments with the original usage exit code', () => {
  // Arrange & Act
  const result = spawnSync(process.execPath, ['--import', 'tsx', resolve('scripts/deploy/aca.ts')], { encoding: 'utf8' });

  // Assert
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage:/);
});

test('failed Azure invocation removes temporary parameters and does not reveal command output', () => {
  // Arrange
  let parameterFile = '';
  const privateOutput = ['private', 'azure', 'response'].join('-');

  // Act & Assert
  assert.throws(() => deployContainerApps(['production', 'a'], {
    env: configuration(), run(command, args, options) {
      assert.equal(command, 'az');
      assert.equal(options.shell, false);
      parameterFile = args.find(value => value.startsWith('@'))!.slice(1);
      assert.equal(existsSync(parameterFile), true);
      return { status: 1, stderr: privateOutput };
    },
  }), error => {
    assert.ok(error instanceof Error);
    assert.equal(error.message.includes(privateOutput), false);
    return /Azure deployment failed/.test(error.message);
  });

  assert.equal(existsSync(parameterFile), false);
});

test('untrusted deployment output cannot inject a GitHub output line', t => {
  // Arrange
  const root = mkdtempSync(join(tmpdir(), 'myaiagent-output-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'output');

  // Act & Assert
  assert.throws(() => deployContainerApps(['staging', 'a'], {
    env: { ...configuration(), GITHUB_OUTPUT: output },
    run: () => ({ status: 0, stdout: 'example.test\nextra=value' }),
  }), /invalid gateway hostname/);

  assert.equal(existsSync(output), false);
});
