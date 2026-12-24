// Copyright (c) MyAIAgent. All rights reserved.
// Verifies local Bruno orchestration without invoking live providers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLocal, cleanupKnown, safeReport, brunoEnvironment, summaryFileNames, type LocalConfig } from './run.ts';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const manifestApi = require('../../tests/E2E/Bruno/helpers/manifest.cjs') as {
  createManifest(path: string, runId: string): void;
  recordKnownId(path: string, kind: string, id: string): void;
  loadManifest(path: string): { resources: { kind: string; id: string; deleted: boolean }[] };
};
const localConfig = {
  gatewayUrl: 'http://localhost:5200', kernelMemoryUrl: 'http://localhost:5227',
  orchestratorUrl: 'http://localhost:5100', mcpUrl: 'http://localhost:5255',
  indexName: 'myaiagent-test', tier: 'F0', key: 'test-key', keyHeader: 'Authorization',
  visitorKey: 'test-signing-key-with-at-least-32-bytes', visitorIssuer: 'test-issuer',
  visitorAudience: 'test-audience', allowedOrigin: 'http://localhost:3000',
} satisfies LocalConfig;

function temporaryManifest(): { directory: string; path: string } {
  const directory = mkdtempSync(join(tmpdir(), 'bruno-runner-'));
  return { directory, path: join(directory, 'manifest.json') };
}

test('runLocal_WhenPreflightFails_ShouldBlockBeforeLaunchingBruno', async () => {
  // Arrange
  const manifest = temporaryManifest();
  let launchCount = 0;

  try {
    // Act
    const result = await runLocal({
      manifestPath: manifest.path,
      timeoutMs: 100,
      cleanupTimeoutMs: 100,
      preflight: async () => { throw new Error('Missing local service'); },
      spawnCli: async () => { launchCount++; return 0; },
      cleanup: async () => true,
    });

    // Assert
    assert.deepEqual(result, { status: 'BLOCKED', exitCode: 1 });
    assert.equal(launchCount, 0);
  } finally {
    rmSync(manifest.directory, { recursive: true, force: true });
  }
});

test('runLocal_WhenCliFailsAfterCreatingData_ShouldStillCleanUp', async () => {
  // Arrange
  const manifest = temporaryManifest();
  let cleanupCount = 0;

  try {
    // Act
    const result = await runLocal({
      manifestPath: manifest.path,
      timeoutMs: 100,
      cleanupTimeoutMs: 100,
      preflight: async () => {},
      spawnCli: async () => 1,
      cleanup: async () => { cleanupCount++; return true; },
    });

    // Assert
    assert.deepEqual(result, { status: 'FAIL', exitCode: 1 });
    assert.equal(cleanupCount, 1);
  } finally {
    rmSync(manifest.directory, { recursive: true, force: true });
  }
});

test('runLocal_WhenCleanupFails_ShouldFailEvenAfterSuccessfulCli', async () => {
  // Arrange
  const manifest = temporaryManifest();

  try {
    // Act
    const result = await runLocal({
      manifestPath: manifest.path,
      timeoutMs: 100,
      cleanupTimeoutMs: 100,
      preflight: async () => {},
      spawnCli: async () => 0,
      cleanup: async () => false,
    });

    // Assert
    assert.deepEqual(result, { status: 'FAIL', exitCode: 1 });
  } finally {
    rmSync(manifest.directory, { recursive: true, force: true });
  }
});

test('runLocal_WhenCliTimesOutWithUnknownServerId_ShouldMarkIncomplete', async () => {
  // Arrange
  const manifest = temporaryManifest();

  try {
    // Act
    const result = await runLocal({
      manifestPath: manifest.path,
      timeoutMs: 20,
      cleanupTimeoutMs: 100,
      preflight: async () => {},
      spawnCli: async (signal: AbortSignal) => new Promise<number>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
      cleanup: async () => true,
    });

    // Assert
    assert.deepEqual(result, { status: 'INCOMPLETE', exitCode: 1 });
  } finally {
    rmSync(manifest.directory, { recursive: true, force: true });
  }
});


test('cleanupKnown_WhenOneDeleteFails_ShouldRetryOnlyRunOwnedUnremovedIds', async () => {
  // Arrange
  const manifest = temporaryManifest();
  const originalFetch = globalThis.fetch;
  const visited: string[] = [];
  manifestApi.createManifest(manifest.path, 'run-456');
  manifestApi.recordKnownId(manifest.path, 'agent', 'owned-agent');
  manifestApi.recordKnownId(manifest.path, 'conversation', 'owned-chat');
  let firstConversationCall = true;
  globalThis.fetch = async input => {
    const url = String(input);
    visited.push(url);
    if (url.endsWith('/owned-chat') && firstConversationCall) {
      firstConversationCall = false;
      return new Response(null, { status: 503 });
    }
    return new Response(null, { status: 404 });
  };

  try {
    // Act
    const first = await cleanupKnown(localConfig, manifest.path, new AbortController().signal);
    const afterFirst = manifestApi.loadManifest(manifest.path).resources;
    const second = await cleanupKnown(localConfig, manifest.path, new AbortController().signal);

    // Assert
    assert.equal(first, false);
    assert.deepEqual(afterFirst.map(resource => [resource.id, resource.deleted]), [
      ['owned-agent', true], ['owned-chat', false],
    ]);
    assert.equal(second, true);
    assert.deepEqual(visited, [
      'http://localhost:5200/api/conversations/owned-chat',
      'http://localhost:5200/api/admin/agents/owned-agent',
      'http://localhost:5200/api/conversations/owned-chat',
    ]);
    assert.ok(manifestApi.loadManifest(manifest.path).resources.every(resource => resource.deleted));
  } finally {
    globalThis.fetch = originalFetch;
    rmSync(manifest.directory, { recursive: true, force: true });
  }
});

test('safeReport_WhenRawReportContainsSecretsAndSkippedCases_ShouldReturnOnlyCountsAndMissingRequests', () => {
  // Arrange
  const temporary = temporaryManifest();
  const reportPath = join(temporary.directory, 'report.json');
  writeFileSync(reportPath, JSON.stringify([{ results: [{
    status: 'skipped', test: { filename: '010-chat-stream.bru' },
    request: { headers: { Authorization: 'Bearer secret-token' }, body: 'private prompt' },
  }] }]));

  try {
    // Act
    const report = safeReport(reportPath);

    // Assert
    assert.ok(report);
    assert.ok(report.missingRequests.includes('010-chat-stream.bru'));
    assert.equal(report.skipped, 1);
    assert.doesNotMatch(JSON.stringify(report), /secret-token|private prompt|Authorization/);
    assert.equal(existsSync(reportPath), false);
  } finally {
    rmSync(temporary.directory, { recursive: true, force: true });
  }
});

test('brunoEnvironment_WhenParentHoldsOtherCredentials_ShouldPassOnlyAllowlistedAndE2eValues', () => {
  // Arrange
  const parent = { PATH: '/usr/bin', HOME: '/home/operator', AZURE_CLIENT_SECRET: 'secret', GITHUB_TOKEN: 'token' };

  // Act
  const environment = brunoEnvironment(localConfig, 'run-1', '/tmp/manifest.json', parent);

  // Assert
  assert.equal(environment.PATH, '/usr/bin');
  assert.equal(environment.HOME, '/home/operator');
  assert.equal(environment.E2E_RUN_ID, 'run-1');
  assert.equal(environment.AZURE_CLIENT_SECRET, undefined);
  assert.equal(environment.GITHUB_TOKEN, undefined);
});

test('summaryFileNames_WhenCleanupRetried_ShouldNotReuseTheOriginalRunNames', () => {
  // Arrange / Act
  const run = summaryFileNames(false);
  const cleanup = summaryFileNames(true);

  // Assert
  assert.deepEqual(run, { summary: 'summary.json', junit: 'summary.junit.xml' });
  assert.notEqual(cleanup.summary, run.summary);
  assert.notEqual(cleanup.junit, run.junit);
});
