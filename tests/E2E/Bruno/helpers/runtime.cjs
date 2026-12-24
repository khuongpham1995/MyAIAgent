/**
 * MyAIAgent | E2E · Bruno
 *
 * Keeps request setup and assertions consistent without exposing provider content.
 */
const manifest = require('./manifest.cjs');
const { parseSse, captureSessionId } = require('./sse.cjs');
const { createHmac } = require('node:crypto');

function check(value, message) {
  if (!value) throw new Error(message);
}

function signVisitorToken({ key, issuer, audience, subject, now = Math.floor(Date.now() / 1000) }) {
  check(typeof key === 'string' && Buffer.byteLength(key) >= 32, 'Visitor signing key requires 32 bytes.');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const content = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss: issuer, aud: audience, sub: subject, iat: now, nbf: now - 5, exp: now + 3600 })}`;
  return `${content}.${createHmac('sha256', key).update(content).digest('base64url')}`;
}

function setup(bru) {
  const get = (name, fallback) => bru.getProcessEnv(name) || fallback;
  const path = get('E2E_MANIFEST_PATH');
  check(path, 'Use npm run e2e:local to initialize the run manifest.');
  const run = manifest.loadManifest(path);
  bru.setVar('manifestPath', path);
  bru.setVar('runId', run.runId);
  bru.setVar('gatewayUrl', get('E2E_GATEWAY_URL', bru.getEnvVar('gatewayUrl')));
  bru.setVar('kernelMemoryUrl', get('E2E_KERNEL_MEMORY_URL', bru.getEnvVar('kernelMemoryUrl')));
  bru.setVar('indexName', get('E2E_INDEX_NAME', 'myaiagent-test'));
  bru.setVar('allowedOrigin', get('E2E_ALLOWED_ORIGIN'));
  bru.setVar('ocrTier', get('E2E_OCR_TIER'));
  bru.setVar('kernelMemoryKey', get('E2E_KERNEL_MEMORY_KEY', ''));
  for (const visitor of ['A', 'B']) {
    bru.setVar(`visitorToken${visitor}`, signVisitorToken({ key: get('E2E_VISITOR_SIGNING_KEY'),
      issuer: get('E2E_VISITOR_ISSUER'), audience: get('E2E_VISITOR_AUDIENCE'), subject: `${run.runId}-${visitor}` }));
  }
}

function begin(bru, kind, variable, clientId) {
  const path = bru.getVar('manifestPath');
  const operation = manifest.recordPending(path, kind, clientId);
  bru.setVar(variable, operation);
  // Client-selected document IDs are known even if the upload connection is lost.
  if (clientId) manifest.recordKnownId(path, kind, clientId, operation);
}

function capture(bru, res, kind, variable, operationVariable, streaming = false) {
  const body = res.getBody();
  const id = streaming ? captureSessionId(body) : kind === 'agent' ? body?.data : body?.data?.sessionId;
  if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    manifest.recordKnownId(bru.getVar('manifestPath'), kind, id, bru.getVar(operationVariable));
    bru.setVar(variable, id);
  }
}

function envelope(res) {
  const body = res.getBody();
  check(body && body.isSuccess === true && body.data !== undefined, 'Expected successful application envelope.');
  return body.data;
}

function assertStream(res, expectedId) {
  check(res.getStatus() === 200, 'Expected successful SSE response.');
  const headers = res.getHeaders();
  check(String(headers['content-type']).includes('text/event-stream'), 'Expected SSE content type.');
  const stream = parseSse(res.getBody());
  if (expectedId) check(stream.sessionId === expectedId, 'Stream changed conversation ID.');
  return stream;
}

async function poll(bru, name, ready) {
  const key = `poll-${name}`;
  const started = bru.getVar(key) || Date.now();
  bru.setVar(key, started);
  if (ready) return true;
  check(Date.now() - started < 120000, 'Document did not become searchable within 120 seconds.');
  await bru.sleep(2000);
  bru.setNextRequest(name);
  return false;
}

function hasDocument(res, id, filename, marker, pages, pageMarkers = {}) {
  if (res.getStatus() !== 200) return false;
  const citations = res.getBody()?.results;
  if (!Array.isArray(citations)) return false;
  if (citations.some(c => c.documentId !== id)) return false;
  const matches = citations.filter(c => c.documentId === id && c.sourceName === filename);
  const partitions = matches.flatMap(c => c.partitions || []);
  const normalize = text => String(text).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!partitions.some(p => normalize(p.text).includes(normalize(marker)))) return false;
  if (pages === null) return true;
  return pages.every(page => partitions.some(p => Number(p.sectionNumber) === page && normalize(p.text).includes(normalize(pageMarkers[page] || marker))));
}

module.exports = { check, setup, begin, capture, envelope, assertStream, poll, hasDocument, signVisitorToken };
