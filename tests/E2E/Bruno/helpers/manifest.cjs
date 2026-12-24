/**
 * MyAIAgent | E2E · Bruno
 *
 * Persists exact run-owned IDs before assertions so failed runs remain recoverable.
 */
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const kinds = new Set(['document', 'agent', 'conversation', 'visitorConversation']);
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

function requireKind(kind) {
  if (!kinds.has(kind)) throw new Error('Invalid resource kind.');
}

function requireId(id) {
  if (!validId(id)) throw new Error('Invalid resource ID.');
}

function saveManifest(filename, data) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, filename);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function createManifest(filename, runId) {
  requireId(runId);
  if (fs.existsSync(filename)) throw new Error('Run manifest already exists.');
  const data = { version: 1, runId, createdAt: new Date().toISOString(), resources: [], pending: [], incomplete: [] };
  saveManifest(filename, data);
  return data;
}

function loadManifest(filename) {
  const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (data.version !== 1 || !validId(data.runId) || !Array.isArray(data.resources) || !Array.isArray(data.pending) || !Array.isArray(data.incomplete)) {
    throw new Error('Invalid run manifest.');
  }
  for (const item of data.resources) {
    requireKind(item.kind);
    requireId(item.id);
    if (typeof item.deleted !== 'boolean') throw new Error('Invalid resource state.');
  }
  for (const item of data.pending) {
    requireKind(item.kind);
    requireId(item.operationId);
    if (item.clientId !== undefined) requireId(item.clientId);
  }
  return data;
}

function recordPending(filename, kind, clientId) {
  requireKind(kind);
  if (clientId !== undefined) requireId(clientId);
  const data = loadManifest(filename);
  const operationId = randomUUID();
  data.pending.push({ operationId, kind, ...(clientId ? { clientId } : {}), createdAt: new Date().toISOString() });
  saveManifest(filename, data);
  return operationId;
}

function recordKnownId(filename, kind, id, operationId) {
  requireKind(kind);
  requireId(id);
  const data = loadManifest(filename);
  if (!data.resources.some(item => item.kind === kind && item.id === id)) data.resources.push({ kind, id, deleted: false });
  data.pending = data.pending.filter(item => !(item.kind === kind && (item.operationId === operationId || item.clientId === id)));
  saveManifest(filename, data);
}

function recordIncomplete(filename, kind, runTag) {
  requireKind(kind);
  requireId(runTag);
  const data = loadManifest(filename);
  if (!data.incomplete.some(item => item.kind === kind && item.runTag === runTag)) {
    data.incomplete.push({ kind, runTag, createdAt: new Date().toISOString() });
  }
  saveManifest(filename, data);
}

function markDeleted(filename, kind, id) {
  requireKind(kind);
  requireId(id);
  const data = loadManifest(filename);
  const item = data.resources.find(item => item.kind === kind && item.id === id);
  if (!item) throw new Error('Refusing to mark an unowned resource.');
  item.deleted = true;
  saveManifest(filename, data);
}

module.exports = { createManifest, loadManifest, recordPending, recordKnownId, recordIncomplete, markDeleted };
