/**
 * MyAIAgent | E2E · Tooling
 *
 * Runs the local Bruno collection and deletes only resources recorded for its run.
 */

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const collectionRoot = resolve(repositoryRoot, 'tests/E2E/Bruno');
const manifest = require('../../tests/E2E/Bruno/helpers/manifest.cjs') as {
  createManifest(path: string, runId: string): unknown;
  loadManifest(path: string): RunManifest;
  markDeleted(path: string, kind: ResourceKind, id: string): void;
  recordIncomplete(path: string, kind: ResourceKind, runTag: string): void;
};
const { signVisitorToken } = require('../../tests/E2E/Bruno/helpers/runtime.cjs') as {
  signVisitorToken(options: { key: string; issuer: string; audience: string; subject: string }): string;
};

export type ResourceKind = 'document' | 'agent' | 'conversation' | 'visitorConversation';
type RunStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'INCOMPLETE';
export type RunManifest = {
  runId: string;
  resources: { kind: ResourceKind; id: string; deleted: boolean }[];
  pending: { kind: ResourceKind; operationId: string; clientId?: string }[];
  incomplete: unknown[];
};

export type RunOptions = {
  manifestPath: string;
  timeoutMs: number;
  cleanupTimeoutMs: number;
  preflight: () => Promise<void>;
  spawnCli: (signal: AbortSignal) => Promise<number>;
  cleanup: (signal: AbortSignal) => Promise<boolean>;
};

export type RunResult = { status: RunStatus; exitCode: number };

async function within<T>(milliseconds: number, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const running = task(controller.signal);
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Operation timed out.'));
    }, milliseconds);
  });
  try {
    return await Promise.race([running, timeout]);
  } catch (error) {
    // An aborted CLI must close before cleanup starts touching the same resources.
    if (controller.signal.aborted) {
      let settleTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([running.catch(() => undefined), new Promise<void>(resolveDelay => {
          settleTimer = setTimeout(resolveDelay, 6000);
        })]);
      } finally {
        if (settleTimer) clearTimeout(settleTimer);
      }
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runLocal(options: RunOptions): Promise<RunResult> {
  try {
    await options.preflight();
  } catch {
    return { status: 'BLOCKED', exitCode: 1 };
  }

  let status: RunStatus = 'FAIL';
  try {
    const cliCode = await within(options.timeoutMs, options.spawnCli);
    status = cliCode === 0 ? 'PASS' : 'FAIL';
  } catch (error) {
    status = error instanceof Error && error.message === 'Operation timed out.' ? 'INCOMPLETE' : 'FAIL';
  } finally {
    try {
      const cleaned = await within(options.cleanupTimeoutMs, options.cleanup);
      if (!cleaned && status !== 'INCOMPLETE') status = 'FAIL';
    } catch {
      if (status !== 'INCOMPLETE') status = 'FAIL';
    }
  }

  if (existsSync(options.manifestPath)) {
    const run = manifest.loadManifest(options.manifestPath);
    const unknown = run.pending.filter(operation => !operation.clientId);
    for (const operation of unknown)
      manifest.recordIncomplete(options.manifestPath, operation.kind, run.runId);
    if (unknown.length > 0 || run.incomplete.length > 0)
      status = 'INCOMPLETE';
    if (run.resources.some(resource => !resource.deleted) && status !== 'INCOMPLETE')
      status = 'FAIL';
  }
  return { status, exitCode: status === 'PASS' ? 0 : 1 };
}

export type LocalConfig = {
  gatewayUrl: string;
  kernelMemoryUrl: string;
  orchestratorUrl: string;
  mcpUrl: string;
  indexName: string;
  tier: 'F0' | 'S0';
  key: string;
  keyHeader: string;
  visitorKey: string;
  visitorIssuer: string;
  visitorAudience: string;
  allowedOrigin: string;
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for local E2E.`);
  return value;
}

function localUrl(name: string, fallback: string): string {
  const value = process.env[name] || fallback;
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/')
      return url.origin;
  } catch { /* Use one safe, name-only error for malformed input. */ }
  throw new Error(`${name} must be an HTTP(S) loopback service root.`);
}

export function readConfig(): LocalConfig {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13))
    throw new Error('Bruno 4.3.0 local E2E requires Node.js 22.13 or later.');
  if (required('E2E_DEV_RESOURCES_CONFIRMED') !== 'yes')
    throw new Error('Confirm dev-only Azure resources with E2E_DEV_RESOURCES_CONFIRMED=yes.');
  const tier = required('E2E_OCR_TIER').toUpperCase();
  if (tier !== 'F0' && tier !== 'S0') throw new Error('E2E_OCR_TIER must be F0 or S0.');
  const visitorKey = required('E2E_VISITOR_SIGNING_KEY');
  if (Buffer.byteLength(visitorKey) < 32) throw new Error('E2E_VISITOR_SIGNING_KEY requires at least 32 bytes.');
  required('E2E_PUBLIC_AGENT_ID');
  const indexName = required('E2E_INDEX_NAME');
  if (indexName !== 'myaiagent-test') throw new Error('Local E2E only permits the myaiagent-test index.');
  const allowedOrigin = required('E2E_ALLOWED_ORIGIN');
  try {
    const origin = new URL(allowedOrigin);
    if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== allowedOrigin)
      throw new Error('E2E_ALLOWED_ORIGIN must be an HTTP(S) origin.');
  } catch { throw new Error('E2E_ALLOWED_ORIGIN must be an HTTP(S) origin.'); }
  const keyHeader = process.env.E2E_KERNEL_MEMORY_HEADER || 'Authorization';
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(keyHeader))
    throw new Error('E2E_KERNEL_MEMORY_HEADER must be a valid HTTP header name.');
  return {
    gatewayUrl: localUrl('E2E_GATEWAY_URL', 'http://localhost:5200'),
    kernelMemoryUrl: localUrl('E2E_KERNEL_MEMORY_URL', 'http://localhost:5227'),
    orchestratorUrl: localUrl('E2E_ORCHESTRATOR_URL', 'http://localhost:5100'),
    mcpUrl: localUrl('E2E_MCP_URL', 'http://localhost:5255'),
    indexName,
    tier,
    key: required('E2E_KERNEL_MEMORY_KEY'),
    keyHeader,
    visitorKey,
    visitorIssuer: required('E2E_VISITOR_ISSUER'),
    visitorAudience: required('E2E_VISITOR_AUDIENCE'),
    allowedOrigin,
  };
}

async function probe(url: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(`${url}/health/ready`, { signal });
  if (!response.ok) throw new Error('Local service health probe failed.');
}

function createRunId(): string {
  return `bruno-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
}

// Bruno scripts run in developer mode, so the operator's other credentials must not reach them.
export function brunoEnvironment(config: LocalConfig, runId: string, manifestPath: string,
  source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'SystemRoot']
    .filter(name => source[name] !== undefined).map(name => [name, source[name]]));
  return {
    ...inherited,
    E2E_RUN_ID: runId, E2E_MANIFEST_PATH: manifestPath,
    E2E_GATEWAY_URL: config.gatewayUrl, E2E_KERNEL_MEMORY_URL: config.kernelMemoryUrl,
    E2E_INDEX_NAME: config.indexName, E2E_OCR_TIER: config.tier,
    E2E_ALLOWED_ORIGIN: config.allowedOrigin,
    E2E_KERNEL_MEMORY_KEY: config.key, E2E_KERNEL_MEMORY_HEADER: config.keyHeader,
    E2E_VISITOR_SIGNING_KEY: config.visitorKey,
    E2E_VISITOR_ISSUER: config.visitorIssuer, E2E_VISITOR_AUDIENCE: config.visitorAudience,
  };
}

// Cleanup retries must not replace the evidence of the run they clean up.
export function summaryFileNames(isCleanup: boolean): { summary: string; junit: string } {
  const prefix = isCleanup ? 'cleanup-' : '';
  return { summary: `${prefix}summary.json`, junit: `${prefix}summary.junit.xml` };
}

function spawnBruno(config: LocalConfig, runId: string, manifestPath: string, reportPath: string, signal: AbortSignal): Promise<number> {
  return new Promise((resolveRun, reject) => {
    writeFileSync(reportPath, '', { mode: 0o600, flag: 'wx' });
    const executable = resolve(repositoryRoot, 'node_modules/@usebruno/cli/bin/bru.js');
    const args = [executable, 'run', '--env', 'Local', '--sandbox', 'developer', '--bail', '--noproxy',
      '--reporter-json', reportPath, '--reporter-skip-all-headers', '--reporter-skip-body'];
    const child = spawn(process.execPath, args, { cwd: collectionRoot, stdio: 'ignore',
      env: brunoEnvironment(config, runId, manifestPath) });
    const abort = () => {
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 5000);
      child.once('close', () => clearTimeout(force));
    };
    signal.addEventListener('abort', abort, { once: true });
    child.once('error', error => { signal.removeEventListener('abort', abort); reject(error); });
    child.once('close', code => { signal.removeEventListener('abort', abort); resolveRun(code ?? 1); });
  });
}

export type SafeReport = {
  requests: number;
  passed: number;
  failed: number;
  skipped: number;
  covered: number;
  cases: Record<string, boolean>;
  missingRequests: string[];
};

export function safeReport(path: string, tier: 'F0' | 'S0' = 'F0'): SafeReport | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    const iterations = Array.isArray(raw) ? raw : [];
    const results = iterations.flatMap(item => Array.isArray((item as { results?: unknown[] })?.results)
      ? (item as { results: unknown[] }).results : []);
    const passedFiles = new Set(results.filter(item => {
      const result = item as { status?: string; testResults?: { status?: string }[] };
      return result.status === 'pass' && Array.isArray(result.testResults)
        && result.testResults.some(test => test.status === 'pass')
        && result.testResults.every(test => test.status === 'pass');
    }).map(item => (item as { test?: { filename?: string } }).test?.filename));
    const coverage = JSON.parse(readFileSync(resolve(collectionRoot, 'api-coverage.json'), 'utf8')) as Record<string, string[]>;
    const cases = Object.fromEntries(Object.entries(coverage).map(([operation, files]) =>
      [operation, files.some(file => passedFiles.has(file))]));
    const covered = Object.values(cases).filter(Boolean).length;
    const fixtureInventory = JSON.parse(readFileSync(resolve(collectionRoot, 'fixtures/manifest.json'), 'utf8')) as
      { file: string; f0Reject?: boolean }[];
    const permittedSkips = new Set(tier === 'S0' ? fixtureInventory.filter(item => item.f0Reject).flatMap(item => {
      const slug = item.file.replaceAll('.', '-');
      return [`upload-${slug}`, `rejected-search-${slug}`];
    }) : []);
    const expected = readdirSync(collectionRoot).filter(file => /^\d{3}-.*\.bru$/.test(file));
    const skippedFiles = new Set(results.filter(item => (item as { status?: string })?.status === 'skipped')
      .map(item => (item as { test?: { filename?: string } }).test?.filename));
    const missingRequests = expected.filter(file => {
      if (passedFiles.has(file)) return false;
      return !(permittedSkips.has(file.replace(/^\d{3}-/, '').replace(/\.bru$/, '')) && skippedFiles.has(file));
    });
    const skipped = results.filter(item => (item as { status?: string })?.status === 'skipped').length;
    const passed = results.filter(item => (item as { status?: string })?.status === 'pass').length;
    return { requests: results.length, passed, failed: results.length - passed - skipped, skipped, covered, cases, missingRequests };
  } catch {
    return null;
  } finally {
    unlinkSync(path);
  }
}

async function deleteExact(config: LocalConfig, run: RunManifest, item: RunManifest['resources'][number], signal: AbortSignal): Promise<boolean> {
  const visitorToken = signVisitorToken({ key: config.visitorKey, issuer: config.visitorIssuer,
    audience: config.visitorAudience, subject: `${run.runId}-A` });
  const url = item.kind === 'document'
    ? `${config.kernelMemoryUrl}/documents?index=${encodeURIComponent(config.indexName)}&documentId=${encodeURIComponent(item.id)}`
    : item.kind === 'agent' ? `${config.gatewayUrl}/api/admin/agents/${encodeURIComponent(item.id)}`
    : item.kind === 'visitorConversation' ? `${config.gatewayUrl}/api/public/conversations/${encodeURIComponent(item.id)}`
    : `${config.gatewayUrl}/api/conversations/${encodeURIComponent(item.id)}`;
  const headers: Record<string, string> = {};
  if (item.kind === 'document') headers[config.keyHeader] = config.key;
  if (item.kind === 'visitorConversation') headers.Authorization = `Bearer ${visitorToken}`;
  const response = await fetch(url, { method: 'DELETE', headers, signal, redirect: 'error' });
  if (!(response.ok || response.status === 404)) return false;
  if (item.kind === 'document') {
    const statusUrl = `${config.kernelMemoryUrl}/upload-status?index=${encodeURIComponent(config.indexName)}&documentId=${encodeURIComponent(item.id)}`;
    for (let attempt = 0; attempt < 20; attempt++) {
      const check = await fetch(statusUrl,
        { headers: { [config.keyHeader]: config.key }, signal, redirect: 'error' });
      if (check.status === 404) return true;
      if (check.status !== 200) return false;
      const state = await check.json() as { empty?: boolean };
      if (state.empty) return true;
      await new Promise<void>((resolveDelay, rejectDelay) => {
        const onAbort = () => { clearTimeout(timer); rejectDelay(new Error('Cleanup timed out.')); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolveDelay(); }, 2000);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    return false;
  }
  return true;
}

export async function cleanupKnown(config: LocalConfig, path: string, signal: AbortSignal): Promise<boolean> {
  const run = manifest.loadManifest(path);
  let success = true;
  for (const item of [...run.resources].reverse()) {
    if (item.deleted) continue;
    try {
      const deleted = await deleteExact(config, run, item, signal);
      if (deleted) manifest.markDeleted(path, item.kind, item.id);
      else success = false;
    } catch {
      success = false;
    }
  }
  return success;
}

async function main(): Promise<void> {
  const isCleanup = process.argv[2] === 'cleanup';
  let config: LocalConfig;
  try { config = readConfig(); }
  catch (error) { console.error(`BLOCKED — ${error instanceof Error ? error.message : 'Configuration failed.'}`); process.exitCode = 1; return; }

  const runId = isCleanup ? undefined : createRunId();
  const manifestPath = isCleanup ? process.argv[3] : resolve(repositoryRoot, 'artifacts/e2e', runId!, 'manifest.json');
  if (!manifestPath || (isCleanup && !existsSync(manifestPath))) {
    console.error('Usage: npm run e2e:cleanup -- artifacts/e2e/<run>/manifest.json');
    process.exitCode = 1;
    return;
  }
  if (!isCleanup) { mkdirSync(dirname(manifestPath), { recursive: true, mode: 0o700 }); manifest.createManifest(manifestPath, runId!); }
  const run = manifest.loadManifest(manifestPath);
  const reportPath = resolve(dirname(manifestPath), 'bruno-untrusted.json');
  const preflight = async () => {
    if (!isCleanup && !existsSync(resolve(repositoryRoot, 'node_modules/@usebruno/cli/bin/bru.js')))
      throw new Error('Run npm ci before E2E.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const urls = isCleanup ? [config.gatewayUrl, config.kernelMemoryUrl]
      : [config.gatewayUrl, config.kernelMemoryUrl, config.orchestratorUrl, config.mcpUrl];
    try { await Promise.all(urls
      .map(url => probe(url, controller.signal))); }
    finally { clearTimeout(timer); }
  };
  let result: RunResult;
  let cli: SafeReport | null;
  try {
    result = isCleanup
      ? await runLocal({ manifestPath, timeoutMs: 1, cleanupTimeoutMs: 120000, preflight,
        spawnCli: async () => 0, cleanup: signal => cleanupKnown(config, manifestPath, signal) })
      : await runLocal({ manifestPath, timeoutMs: 900000, cleanupTimeoutMs: 120000, preflight,
        spawnCli: signal => spawnBruno(config, run.runId, manifestPath, reportPath, signal),
        cleanup: signal => cleanupKnown(config, manifestPath, signal) });
  } finally {
    // Bruno's raw report is temporary and never survives normal runner completion.
    cli = safeReport(reportPath, config.tier);
  }
  if (!isCleanup && result.status === 'PASS' && (!cli || cli.covered !== 18 || cli.requests === 0
    || cli.failed > 0 || cli.missingRequests.length > 0)) {
    result.status = 'FAIL';
    result.exitCode = 1;
  }
  const report = { runId: run.runId, status: result.status, cli };
  const names = summaryFileNames(isCleanup);
  const safePath = resolve(dirname(manifestPath), names.summary);
  writeFileSync(safePath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  const escapeXml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const cases = Object.entries(cli?.cases || {});
  if (result.exitCode && cases.every(([, passed]) => passed)) cases.push(['run-and-cleanup', false]);
  const tests = cases.map(([name, passed]) => `<testcase classname="gateway" name="${escapeXml(name)}">${passed ? '' : '<failure message="See sanitized summary and manifest"/>'}</testcase>`).join('');
  const junit = `<testsuite name="local-bruno" tests="${cases.length}" failures="${cases.filter(([, passed]) => !passed).length}" skipped="0">${tests}</testsuite>\n`;
  writeFileSync(resolve(dirname(manifestPath), names.junit), junit, { mode: 0o600 });
  console.log(`${result.status} — manifest ${manifestPath}`);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main();
