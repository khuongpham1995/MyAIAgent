/**
 * MyAIAgent | E2E · Bruno
 *
 * Validates completed SSE responses without including streamed content in errors.
 */
function frames(text) {
  if (typeof text !== 'string') throw new Error('SSE response must be text.');
  return text.replace(/\r\n/g, '\n').split('\n\n');
}

function decode(frame) {
  const lines = frame.split('\n');
  const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
  const payload = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
  if (!payload && lines.every(line => !line || line.startsWith(':'))) return null;
  let data;
  try { data = JSON.parse(payload); } catch { throw new Error('SSE contains malformed data.'); }
  if (!data || typeof data !== 'object' || data.type !== event) throw new Error('SSE event type mismatch.');
  return data;
}

function captureSessionId(text) {
  if (typeof text !== 'string') return undefined;
  // A completed session frame remains useful for cleanup even when later frames fail.
  for (const frame of frames(text).slice(0, -1)) {
    try {
      const data = decode(frame);
      if (data?.type === 'session' && typeof data.sessionId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.sessionId)) return data.sessionId;
    } catch { /* Malformed provider content is rejected by parseSse, never reported verbatim. */ }
  }
  return undefined;
}

function parseSse(text) {
  const blocks = frames(text);
  if (blocks.pop().trim()) throw new Error('SSE stream is truncated.');
  const result = { sessionId: undefined, deltas: [], done: false };
  for (const frame of blocks) {
    const data = decode(frame);
    if (!data) continue;
    if (result.done) throw new Error('SSE contains events after done.');
    switch (data.type) {
      case 'session':
        if (result.sessionId || typeof data.sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.sessionId)) throw new Error('SSE session is invalid.');
        result.sessionId = data.sessionId;
        break;
      case 'delta':
        if (!result.sessionId || typeof data.text !== 'string') throw new Error('SSE delta is invalid.');
        result.deltas.push(data.text);
        break;
      case 'title':
        if (!result.sessionId || typeof data.title !== 'string') throw new Error('SSE title is invalid.');
        break;
      case 'done':
        if (data.sessionId !== undefined && data.sessionId !== result.sessionId) throw new Error('SSE session changed.');
        result.done = true;
        break;
      case 'error': throw new Error('SSE returned an error event.');
      default: throw new Error('SSE event is unsupported.');
    }
  }
  if (!result.done || !result.sessionId || !result.deltas.join('').trim()) throw new Error('SSE stream is incomplete: session, delta and done are required.');
  return result;
}

module.exports = { parseSse, captureSessionId };
