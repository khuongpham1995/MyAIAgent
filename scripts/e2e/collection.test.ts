/**
 * MyAIAgent | E2E · Tooling tests
 *
 * Exercises the checked-in collection through the pinned CLI against deterministic loopback contracts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { safeReport } from './run.ts';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const collection = resolve(root, 'tests/E2E/Bruno');
const { createManifest, loadManifest } = require('../../tests/E2E/Bruno/helpers/manifest.cjs');
type Fixture = { file: string; marker: string; pages: number[] | null; pageMarkers?: Record<string, string>; f0Reject?: boolean };

async function body(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

for (const { brokenStream, tier } of [{ brokenStream: false, tier: 'F0' as const }, { brokenStream: false, tier: 'S0' as const }, { brokenStream: true, tier: 'F0' as const }]) {
  test(`collection_WhenLoopbackStreamIs${brokenStream ? 'Truncated' : 'Complete'}_Should${brokenStream ? 'Fail' : 'ExecuteAllContracts'}_${tier}`, { timeout: 120000 }, async () => {
    // Arrange
    const directory = mkdtempSync(resolve(tmpdir(), 'bruno-collection-'));
    const manifestPath = resolve(directory, 'manifest.json');
    const reportPath = resolve(directory, 'bruno.json');
    createManifest(manifestPath, 'contract-run');
    const fixtures = JSON.parse(readFileSync(resolve(collection, 'fixtures/manifest.json'), 'utf8')) as Fixture[];
    const sessions = new Map<string, { title: string; owner: string }>();
    const documents = new Map<string, Fixture>();
    const visited = new Set<string>();
    let agentExists = false;
    let sessionCount = 0;
    let delayedStatusReads = 0;
    let delayedSearchReads = 0;
    const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
      const url = new URL(request.url!, 'http://localhost');
      const method = request.method!;
      visited.add(`${method} ${url.pathname}`);
      const send = (status: number, data?: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(data === undefined ? '' : JSON.stringify(data));
      };
      const ok = (data: unknown) => send(200, { isSuccess: true, data });
      if (url.pathname.startsWith('/health/')) return send(200);
      if (method === 'OPTIONS') {
        if (request.headers.origin === 'http://localhost:3000') response.setHeader('access-control-allow-origin', request.headers.origin);
        response.writeHead(204); return response.end();
      }
      const raw = await body(request);
      const input = request.headers['content-type']?.includes('application/json') && raw ? JSON.parse(raw) : {};
      if (url.pathname === '/api/admin/agents') {
        if (method === 'GET') return ok(agentExists ? [{ id: 'agent-contract', isDefault: false }] : []);
        if (!input.name) return send(400, { isSuccess: false });
        agentExists = true; return send(201, { isSuccess: true, data: 'agent-contract' });
      }
      if (method === 'DELETE' && url.pathname === '/api/admin/agents/agent-contract') {
        agentExists = false; return send(204);
      }
      if (url.pathname === '/api/admin/tools') return ok([{ name: 'get_date', description: 'Local contract fixture' }]);
      if (url.pathname === '/api/admin/documents') {
        const fixture = fixtures.find(item => raw.includes(`filename="${item.file}"`));
        if (!fixture) return send(400, { isSuccess: false });
        if (fixture.f0Reject) return send(400, { isSuccess: false, message: 'Document upload failed.' });
        documents.set(url.searchParams.get('documentId')!, fixture);
        return ok({ documentId: url.searchParams.get('documentId'), status: 'accepted' });
      }
      if (url.pathname === '/upload-status' && url.searchParams.get('documentId')?.endsWith('-image-jpg') && delayedStatusReads++ === 0) return send(200, { completed: false });
      if (url.pathname === '/upload-status') return send(200, { completed: true, document_id: url.searchParams.get('documentId'), index: 'myaiagent-test' });
      if (url.pathname === '/search') {
        const id = input.filters[0].__document_id[0];
        const fixture = documents.get(id);
        if (String(id).endsWith('-image-jpg') && delayedSearchReads++ === 0) return send(200, { results: [] });
        return send(200, { results: fixture ? [{ documentId: id, sourceName: fixture.file,
          partitions: (fixture.pages || [1]).map(page => ({ text: fixture.pageMarkers?.[String(page)] || fixture.marker, sectionNumber: page })) }] : [] });
      }
      const isPublic = url.pathname.includes('/public/');
      let owner = 'normal';
      if (isPublic) {
        const token = request.headers.authorization?.slice(7);
        if (!token?.includes('.')) return send(401);
        try { owner = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub; }
        catch { return send(401); }
      }
      if (url.pathname === '/api/chat' || url.pathname.startsWith('/sse/')) {
        if (!input.userMessage) return send(400, { isSuccess: false });
        const id = input.sessionId || `session-${++sessionCount}`;
        sessions.set(id, { title: 'Generated title', owner });
        if (url.pathname === '/api/chat') return ok({ sessionId: id, reply: 'Hello.' });
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(`event: session\ndata: ${JSON.stringify({ type: 'session', sessionId: id })}\n\n`);
        response.write('event: delta\ndata: {"type":"delta","text":"Hello."}\n\n');
        if (!brokenStream) response.write(`event: done\ndata: ${JSON.stringify({ type: 'done', sessionId: id })}\n\n`);
        return response.end();
      }
      if (url.pathname.includes('/conversations')) {
        if (url.searchParams.get('page') === '0') return send(400, { isSuccess: false });
        const match = url.pathname.match(/\/conversations\/([^/]+)/);
        if (!match) return ok([...sessions].filter(([, session]) => session.owner === owner).map(([id]) => ({ sessionId: id })));
        const id = match[1];
        const session = sessions.get(id);
        if (!session || session.owner !== owner) return send(404, { isSuccess: false });
        if (method === 'DELETE') { sessions.delete(id); return send(204); }
        if (method === 'PUT') { session.title = input.title; return send(204); }
        return ok({ sessionId: id, title: session.title, messages: [{ role: 'user' }, { role: 'assistant' }] });
      }
      send(500, { isSuccess: false });
    });
    await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const address = server.address() as { port: number };
    let output = '';
    try {
      // Act
      const code = await new Promise<number>((resolveExit, reject) => {
        const child = spawn(process.execPath, [resolve(root, 'node_modules/@usebruno/cli/bin/bru.js'), 'run', '--env', 'Local', '--sandbox', 'developer', '--bail', '--noproxy', '--reporter-json', reportPath, '--reporter-skip-all-headers', '--reporter-skip-body'], {
          cwd: collection, env: { ...process.env, E2E_MANIFEST_PATH: manifestPath,
            E2E_GATEWAY_URL: `http://127.0.0.1:${address.port}`, E2E_KERNEL_MEMORY_URL: `http://127.0.0.1:${address.port}`,
            E2E_INDEX_NAME: 'myaiagent-test', E2E_OCR_TIER: tier, E2E_ALLOWED_ORIGIN: 'http://localhost:3000',
            E2E_VISITOR_SIGNING_KEY: 'synthetic-test-key-with-at-least-32-bytes', E2E_VISITOR_ISSUER: 'contract-issuer', E2E_VISITOR_AUDIENCE: 'contract-audience',
            E2E_KERNEL_MEMORY_KEY: 'synthetic-contract-key' },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        child.stdout.on('data', chunk => { output += chunk; });
        child.stderr.on('data', chunk => { output += chunk; });
        child.on('error', reject);
        const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
        child.on('close', exitCode => { clearTimeout(timer); resolveExit(exitCode ?? 1); });
      });

      // Assert
      assert.equal(code, brokenStream ? 1 : 0, output);
      assert.ok(visited.has('POST /sse/chat'), 'CLI must send the SSE request.');
      const run = loadManifest(manifestPath);
      assert.equal(run.pending.length, 0, 'Returned IDs must be durable before assertions.');
      if (!brokenStream) {
        assert.ok(visited.has('POST /sse/public/chat'));
        assert.ok(visited.has('POST /search'));
        assert.equal(run.resources.filter((item: { kind: string }) => item.kind === 'document').length, fixtures.filter(f => tier === 'F0' || !f.f0Reject).length);
        const report = safeReport(reportPath, tier);
        assert.equal(report?.covered, 18);
        assert.deepEqual(report?.missingRequests, []);
        assert.equal(report?.failed, 0);
        assert.equal(delayedStatusReads, 2, 'Upload readiness must be polled.');
        assert.equal(delayedSearchReads, 2, 'Search visibility must be polled.');
      }
    } finally {
      await new Promise<void>(resolveClose => server.close(() => resolveClose()));
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
