// Copyright (c) MyAIAgent. All rights reserved.
// Verifies finite SSE lifecycle assertions for Bruno CLI.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseSse, captureSessionId } = require('./sse.cjs');

test('parseSse accepts a complete session, delta and done stream', () => {
  // Arrange
  const body = [
    'event: session',
    'data: {"type":"session","sessionId":"session-123"}',
    '',
    'event: delta',
    'data: {"type":"delta","text":"Hello"}',
    '',
    'event: done',
    'data: {"type":"done"}',
    '',
    '',
  ].join('\n');

  // Act
  const result = parseSse(body);

  // Assert
  assert.deepEqual(result, { sessionId: 'session-123', deltas: ['Hello'], done: true });
});

test('parseSse rejects a stream that stops before done but exposes its session for cleanup', () => {
  // Arrange
  const body = 'event: session\ndata: {"type":"session","sessionId":"session-456"}\n\nevent: delta\ndata: {"type":"delta","text":"Partial"}\n\n';

  // Act
  const sessionId = captureSessionId(body);
  const assertion = () => parseSse(body);

  // Assert
  assert.equal(sessionId, 'session-456');
  assert.throws(assertion, /SSE.*(incomplete|truncated|done)/i);
});

test('parseSse rejects an error event without leaking provider detail', () => {
  // Arrange
  const body = 'event: error\ndata: {"type":"error","message":"secret-token-123"}\n\n';

  // Act
  let error;
  try { parseSse(body); } catch (caught) { error = caught; }

  // Assert
  assert.ok(error instanceof Error);
  assert.doesNotMatch(error.message, /secret-token-123/);
});

test('parseSse rejects malformed and empty frames', () => {
  // Arrange
  const bodies = [
    'event: delta\ndata: {invalid}\n\nevent: done\ndata: {"type":"done"}\n\n',
    'event: session\ndata: {"type":"session","sessionId":"s"}\n\nevent: done\ndata: {"type":"done"}\n\n',
  ];

  // Act
  const assertions = bodies.map(body => () => parseSse(body));

  // Assert
  for (const assertion of assertions) assert.throws(assertion);
});
