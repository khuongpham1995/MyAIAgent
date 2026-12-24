/**
 * MyAIAgent | E2E · Postman contract tests
 *
 * Verifies the generated collection and environments against pinned API and safety contracts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { buildCollection, buildEnvironment } from './generate.ts';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const gatewaySchema = JSON.parse(readFileSync(resolve(repositoryRoot,
  'src/Services/Gateway/MyAIAgent.Gateway.Client/OpenApi/openapi.json'), 'utf8'));

type Item = { name?: string; item?: Item[]; request?: { method?: string; url?: unknown }; event?: { listen?: string; script?: { exec?: string[] | string } }[] };
type RequestItem = { item: Item; service: string; method: string; path: string };

function normalizePath(url: unknown): string {
  assert.equal(typeof url, 'string', 'Postman request URL must be a self-contained string.');
  const path = (url as string).replace(/^\{\{[^}]+\}\}/, '').split('?')[0].replace(/\/$/, '') || '/';
  return path.replace(/\{\{(?:sessionId|visitorSessionId|agentId|orchestratorSessionId|orchestratorAgentId)\}\}/g, '{id}');
}

function flatten(items: Item[], service = ''): RequestItem[] {
  return items.flatMap(item => {
    const folder = item.item ? (service || item.name || '') : service;
    if (item.item) return flatten(item.item, folder);
    assert.ok(item.request, `Item ${item.name} must contain a request.`);
    return [{ item, service: folder, method: item.request!.method || '', path: normalizePath(item.request!.url) }];
  });
}

function requestKeys(requests: RequestItem[], service: string): Set<string> {
  return new Set(requests.filter(request => request.service === service)
    .map(request => `${request.method.toUpperCase()} ${request.path}`));
}

function variables(environment: any): Map<string, any> {
  return new Map((environment.values || []).map((entry: any) => [entry.key, entry]));
}

test('buildCollection_WhenGenerated_ShouldCoverGatewayOpenApiOperations', () => {
  // Arrange
  const expected = Object.entries(gatewaySchema.paths).flatMap(([path, methods]) =>
    Object.keys(methods as object).filter(method => /^(get|post|put|patch|delete)$/i.test(method))
      .map(method => `${method.toUpperCase()} ${path}`));

  // Act
  const requests = flatten(buildCollection(repositoryRoot).item);
  const actual = requestKeys(requests, 'Gateway');

  // Assert
  assert.deepEqual(expected.filter(operation => !actual.has(operation)), [], 'Gateway requests must cover the pinned OpenAPI contract.');
});

test('buildCollection_WhenGenerated_ShouldCoverInternalDiagnostics', () => {
  // Arrange
  const required: Record<string, string[]> = {
    Orchestrator: ['POST /api/chat', 'POST /sse/chat', 'GET /api/conversations', 'GET /api/conversations/{id}',
      'PUT /api/conversations/{id}/title', 'DELETE /api/conversations/{id}', 'GET /api/agents',
      'POST /api/agents', 'DELETE /api/agents/{id}'],
    KernelMemory: ['POST /upload', 'GET /upload-status', 'POST /ask', 'POST /search', 'GET /download',
      'GET /indexes', 'DELETE /indexes', 'DELETE /documents'],
    McpServer: ['POST /mcp', 'POST /'],
  };

  // Act
  const requests = flatten(buildCollection(repositoryRoot).item);

  // Assert
  for (const [service, operations] of Object.entries(required)) {
    const actual = requestKeys(requests, service);
    assert.deepEqual(operations.filter(operation => !actual.has(operation)), [], `${service} diagnostics are incomplete.`);
  }
  for (const service of ['Gateway', 'Orchestrator', 'KernelMemory', 'McpServer']) {
    const actual = requestKeys(requests, service);
    assert.ok(actual.has('GET /health/live') || actual.has('GET /health/ready'), `${service} needs a health request.`);
  }
});

test('buildCollection_WhenGenerated_ShouldHaveUniqueNamesAndExecutableLocalScripts', () => {
  // Arrange
  const collection = buildCollection(repositoryRoot);

  // Act
  const requests = flatten(collection.item);
  const names = requests.map(({ item }) => item.name);

  // Assert
  assert.equal(new Set(names).size, names.length, 'Request names must be unique for Newman selection and reporting.');
  for (const { item } of requests) {
    for (const listen of ['prerequest', 'test']) {
      const event = item.event?.find(entry => entry.listen === listen);
      assert.ok(event, `${item.name} needs a ${listen} event.`);
      const source = Array.isArray(event.script?.exec) ? event.script.exec.join('\n') : event.script?.exec;
      if (typeof source !== 'string') assert.fail(`${item.name} needs a ${listen} script.`);
      assert.ok(source.trim(), `${item.name} needs a nonempty ${listen} script.`);
      assert.doesNotMatch(source, /\b(?:import|require|eval)\s*\(/, `${item.name} must use self-contained scripts.`);
      assert.doesNotMatch(source, /\b(?:import|export)\s+/, `${item.name} must not load external modules.`);
      assert.doesNotThrow(() => new Script(source), `${item.name} has invalid ${listen} JavaScript.`);
    }
  }
});

test('buildCollection_WhenGenerated_ShouldKeepTransportAndCredentialsSafe', () => {
  // Arrange
  const collection = buildCollection(repositoryRoot);

  // Act
  const serialized = JSON.stringify(collection);

  // Assert
  assert.equal(collection.protocolProfileBehavior?.followRedirects, false);
  assert.doesNotMatch(serialized, /"(?:sslVerification|rejectUnauthorized)":false|"insecure":true/i);
  assert.doesNotMatch(serialized, /Bearer\s+(?:eyJ[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{32,})/);
  assert.doesNotMatch(serialized, /(?:sk-|AIza|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)[A-Za-z0-9_-]{12,}/);
});

test('buildEnvironment_WhenLocalOrStaging_ShouldUseSafeDefaultsAndSecretVariables', () => {
  // Arrange
  const expectedUrls: Record<string, string> = {
    gatewayUrl: 'http://localhost:5200', orchestratorUrl: 'http://localhost:5100',
    kernelMemoryUrl: 'http://localhost:5227', mcpUrl: 'http://localhost:5255',
  };
  const secretKeys = ['accessToken', 'visitorTokenA', 'visitorTokenB', 'orchestratorServiceKey',
    'kernelMemoryServiceKey', 'mcpServiceKey'];

  // Act
  const local = variables(buildEnvironment('local'));
  const staging = variables(buildEnvironment('staging'));

  // Assert
  for (const [key, value] of Object.entries(expectedUrls)) assert.equal(local.get(key)?.value, value, key);
  assert.equal(staging.get('gatewayUrl')?.value,
    'https://myaiagent-staging-gateway.purpleisland-a66ae1a7.southeastasia.azurecontainerapps.io');
  for (const key of ['orchestratorUrl', 'kernelMemoryUrl', 'mcpUrl']) assert.equal(staging.get(key)?.value, '', key);
  assert.equal(String(staging.get('internalServicesEnabled')?.value), 'false');
  assert.equal(staging.get('gatewayAuthMode')?.value, 'entra');
  assert.equal(staging.get('runMode')?.value, 'smoke');
  for (const environment of [local, staging]) {
    for (const key of secretKeys) {
      assert.equal(environment.get(key)?.value, '', `${key} must be blank by default.`);
      assert.equal(environment.get(key)?.type, 'secret', `${key} must be a Postman secret variable.`);
    }
  }
});

test('buildCollection_WhenSmokeMode_ShouldGuardMutatingAndProviderRequests', () => {
  // Arrange
  const requests = flatten(buildCollection(repositoryRoot).item);
  const guarded = requests.filter(({ method, path }) =>
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase()) && !path.startsWith('/health/'));

  // Act
  const scripts = guarded.map(({ item }) => ({ name: item.name,
    source: item.event?.find(event => event.listen === 'prerequest')?.script?.exec?.toString() || '' }));

  // Assert
  assert.ok(scripts.length > 0);
  for (const { name, source } of scripts) {
    assert.match(source, /runMode/, `${name} must inspect the smoke/full mode.`);
    assert.match(source, /skipRequest/, `${name} must skip unsafe work in smoke mode.`);
  }
});
