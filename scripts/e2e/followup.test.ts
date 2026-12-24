/**
 * MyAIAgent | E2E · Tooling tests
 *
 * Exercises recovery when a follow-up request creates a replacement conversation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { cleanupKnown, runLocal, type LocalConfig, type RunManifest } from './run.ts';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { createManifest, loadManifest } = require('../../tests/E2E/Bruno/helpers/manifest.cjs') as {
  createManifest(path: string, runId: string): void;
  loadManifest(path: string): RunManifest;
};

for (const responseLost of [false, true]) {
  test(`followup_WhenReplacementResponseIs${responseLost ? 'Lost' : 'Received'}_Should${responseLost ? 'RemainIncomplete' : 'CleanUpReturnedId'}`, { timeout: 30000 }, async () => {
    // Arrange
    const directory = mkdtempSync(resolve(tmpdir(), 'bruno-followup-'));
    const manifestPath = resolve(directory, 'manifest.json');
    createManifest(manifestPath, 'followup-run');
    const deleted: string[] = [];
    let chatCalls = 0;
    const server = createServer(async (request, response) => {
      for await (const ignored of request) { void ignored; }
      response.setHeader('content-type', 'application/json');
      if (request.method === 'DELETE') {
        deleted.push(request.url!);
        response.writeHead(204).end();
      } else if (request.url === '/api/admin/agents') {
        response.writeHead(201).end(JSON.stringify({ isSuccess: true, data: 'owned-agent' }));
      } else if (request.url === '/api/chat') {
        chatCalls++;
        // The application can replace an absent caller-supplied session before writing a reply.
        if (chatCalls === 2 && responseLost) response.destroy();
        else response.end(JSON.stringify({ isSuccess: true, data: {
          sessionId: chatCalls === 1 ? 'original-session' : 'replacement-session', reply: 'Hello.',
        } }));
      } else response.writeHead(404).end();
    });
    await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const config: LocalConfig = {
      gatewayUrl: baseUrl, kernelMemoryUrl: baseUrl, orchestratorUrl: baseUrl, mcpUrl: baseUrl,
      indexName: 'myaiagent-test', tier: 'F0', key: 'synthetic-key', keyHeader: 'Authorization',
      visitorKey: 'synthetic-signing-key-at-least-32-bytes', visitorIssuer: 'fixture',
      visitorAudience: 'fixture', allowedOrigin: 'http://localhost:3000',
    };
    let output = '';
    const spawnCli = (signal: AbortSignal) => new Promise<number>((resolveExit, reject) => {
      const child = spawn(process.execPath, [resolve(root, 'node_modules/@usebruno/cli/bin/bru.js'), 'run',
        '003-agent-create.bru', '007-chat-create.bru', '008-chat-followup.bru',
        '--env', 'Local', '--sandbox', 'developer', '--bail', '--noproxy'], {
        cwd: resolve(root, 'tests/E2E/Bruno'), stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, E2E_MANIFEST_PATH: manifestPath, E2E_GATEWAY_URL: baseUrl,
          E2E_KERNEL_MEMORY_URL: baseUrl, E2E_VISITOR_SIGNING_KEY: config.visitorKey,
          E2E_VISITOR_ISSUER: config.visitorIssuer, E2E_VISITOR_AUDIENCE: config.visitorAudience,
          E2E_ALLOWED_ORIGIN: config.allowedOrigin, E2E_OCR_TIER: 'F0' },
      });
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { output += chunk; });
      const abort = () => child.kill('SIGKILL');
      signal.addEventListener('abort', abort, { once: true });
      child.once('error', reject);
      child.once('close', code => { signal.removeEventListener('abort', abort); resolveExit(code ?? 1); });
    });

    try {
      // Act
      const result = await runLocal({ manifestPath, preflight: async () => {}, spawnCli,
        cleanup: signal => cleanupKnown(config, manifestPath, signal), timeoutMs: 20000, cleanupTimeoutMs: 5000 });

      // Assert
      assert.equal(chatCalls, 2, output);
      assert.equal(result.status, responseLost ? 'INCOMPLETE' : 'FAIL', output);
      assert.equal(result.exitCode, 1);
      const run = loadManifest(manifestPath);
      assert.deepEqual(deleted, responseLost
        ? ['/api/conversations/original-session', '/api/admin/agents/owned-agent']
        : ['/api/conversations/replacement-session', '/api/conversations/original-session', '/api/admin/agents/owned-agent']);
      assert.ok(run.resources.every(resource => resource.deleted));
      assert.equal(run.pending.length, responseLost ? 1 : 0);
      assert.equal(run.incomplete.length, responseLost ? 1 : 0);
    } finally {
      await new Promise<void>(resolveClose => server.close(() => resolveClose()));
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
