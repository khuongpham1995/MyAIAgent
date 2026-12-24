// Copyright (c) MyAIAgent. All rights reserved.
// Tests durable ownership tracking for local Bruno E2E cleanup.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  createManifest,
  recordPending,
  recordKnownId,
  recordIncomplete,
  loadManifest,
} = require('./manifest.cjs');

test('manifest persists exact owned resources across separate invocations', () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'bruno-manifest-'));
  const path = join(directory, 'manifest.json');

  try {
    createManifest(path, 'run-123');
    const upload = recordPending(path, 'document', 'doc-run-123');

    // Act
    recordKnownId(path, 'document', 'doc-run-123', upload);
    recordKnownId(path, 'agent', 'agent-456');
    const manifest = loadManifest(path);

    // Assert
    assert.equal(manifest.version, 1);
    assert.equal(manifest.runId, 'run-123');
    assert.deepEqual(manifest.resources.map(({ kind, id }) => [kind, id]), [
      ['document', 'doc-run-123'],
      ['agent', 'agent-456'],
    ]);
    assert.deepEqual(manifest.pending, []);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).resources.length, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('unknown server id after create timeout remains incomplete without broad deletion metadata', () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'bruno-manifest-'));
  const path = join(directory, 'manifest.json');

  try {
    createManifest(path, 'run-456');
    const operationId = recordPending(path, 'conversation');

    // Act
    recordIncomplete(path, 'conversation', 'run-456');
    const manifest = loadManifest(path);

    // Assert
    assert.equal(manifest.pending.length, 1);
    assert.equal(manifest.pending[0].operationId, operationId);
    assert.equal(manifest.pending[0].kind, 'conversation');
    assert.deepEqual(manifest.resources, []);
    assert.equal(manifest.incomplete.length, 1);
    assert.doesNotMatch(readFileSync(path, 'utf8'), /development:anonymous|Bearer|Authorization|secret/i);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('manifest never persists a token passed as an invalid resource id', () => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), 'bruno-manifest-'));
  const path = join(directory, 'manifest.json');

  try {
    createManifest(path, 'run-789');

    // Act
    assert.throws(() => recordKnownId(path, 'agent', 'Bearer abc.def.ghi'));

    // Assert
    assert.deepEqual(loadManifest(path).resources, []);
    assert.doesNotMatch(readFileSync(path, 'utf8'), /abc\.def\.ghi/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
