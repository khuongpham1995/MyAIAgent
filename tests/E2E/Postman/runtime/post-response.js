/**
 * MyAIAgent | E2E · Postman
 *
 * Checks contracts, tracks test-owned resources, and bounds read-only ingestion polling.
 */
(function () {
    const spec = __REQUEST_SPEC__;
    const setting = (name) => String(pm.environment.get(name) ?? '');
    const variable = (name) => pm.variables.get(name) || pm.collectionVariables.get(name);
    const rejected = spec.fixture?.f0Reject && setting('ocrTier') === 'F0';
    const statuses = spec.kind === 'upload' && rejected ? [400] : (Array.isArray(spec.status) ? spec.status : [spec.status]);
    let data;
    function json() {
        if (data !== undefined) return data;
        try { data = pm.response.json(); }
        catch { pm.test('Response is valid JSON', function () { throw new Error('Expected a JSON response.'); }); }
        return data;
    }
    function check(name, valid) { pm.test(name, function () { pm.expect(Boolean(valid)).to.eql(true); }); }
    function ledger(name) { return JSON.parse(pm.collectionVariables.get(name) || '[]'); }
    function remember(name, identifier) {
        if (typeof identifier !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(identifier)) return false;
        const known = ledger(name);
        if (!known.includes(identifier)) known.push(identifier);
        pm.collectionVariables.set(name, JSON.stringify(known));
        return true;
    }
    function forget(name, identifier) {
        pm.collectionVariables.set(name, JSON.stringify(ledger(name).filter(value => value !== identifier)));
    }
    function poll(ready) {
        const key = 'poll-' + pm.info.requestName + '-' + variable(spec.documentVariable || 'documentId');
        if (ready) { pm.collectionVariables.unset(key); return true; }
        const started = Number(pm.collectionVariables.get(key) || Date.now());
        pm.collectionVariables.set(key, started);
        if (Date.now() - started >= 120000) {
            check('Document is ready within 120 seconds', false);
            return false;
        }
        setTimeout(function () { pm.execution.setNextRequest(pm.info.requestName); }, 2000);
        return false;
    }
    function sseHelpers() {
        const module = { exports: {} };
        __SSE_HELPERS__
        return module.exports;
    }
    function kernelStreamCompletes(text) {
        const blocks = text.replace(/\r\n/g, '\n').split('\n\n');
        if (blocks.pop().trim()) return false;
        let done = false;
        let last = false;
        let successful = false;
        let answer = '';
        for (const block of blocks) {
            const payload = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!payload) continue;
            if (done) return false;
            if (payload === '[DONE]') { done = true; continue; }
            let frame;
            try { frame = JSON.parse(payload); } catch { return false; }
            const state = frame?.streamState;
            if (!['reset', 'append', 'last'].includes(state) || last || typeof frame.text !== 'string') return false;
            answer = state === 'reset' ? frame.text : answer + frame.text;
            if (state === 'last') last = true;
            successful = frame.noResult === false;
        }
        return done && successful && answer.trim().length > 0;
    }
    function rpc() {
        const text = pm.response.text();
        if (String(pm.response.headers.get('Content-Type')).includes('text/event-stream')) {
            for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
                const payload = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
                if (payload) {
                    try { const message = JSON.parse(payload); if (message.id === spec.rpcId) return message; }
                    catch { check('MCP SSE contains valid JSON', false); return undefined; }
                }
            }
            check('MCP response contains the expected request identifier', false);
            return undefined;
        }
        return json();
    }
    if (spec.capture && pm.response.code >= 200 && pm.response.code < 300) {
        const body = json();
        const identifier = spec.capture.field === 'data' ? body?.data : body?.data?.sessionId;
        const recorded = remember(spec.capture.ledger, identifier);
        if (recorded) pm.collectionVariables.set(spec.capture.variable, identifier);
        check('Created identifier is captured for follow-up and cleanup', recorded);
    }
    pm.test('HTTP status matches the contract', function () { pm.expect(pm.response.code).to.be.oneOf(statuses); });
    if (!statuses.includes(pm.response.code)) return;
    if (spec.envelope) check('Application envelope succeeds', json()?.isSuccess === true && json()?.data !== undefined);
    if (spec.errorEnvelope) check('Application error envelope fails safely', json()?.isSuccess === false);
    if (spec.kind === 'html') check('Scalar UI is served', pm.response.text().includes('MyAIAgent Gateway'));
    if (spec.kind === 'openapi') check('OpenAPI includes Entra security', json()?.components?.securitySchemes?.EntraBearer?.scheme === 'bearer');
    if (spec.kind === 'chat') {
        check('Chat contains a reply and session identifier', typeof json()?.data?.reply === 'string' && json().data.reply.trim().length > 0 && Boolean(json().data.sessionId));
        if (spec.sameSession) check('Follow-up retains the conversation', json()?.data?.sessionId === variable(spec.sameSession));
    }
    if (spec.kind === 'stream') {
        const helpers = sseHelpers();
        const identifier = helpers.captureSessionId(pm.response.text());
        if (remember(spec.captureStream.ledger, identifier)) pm.collectionVariables.set(spec.captureStream.variable, identifier);
        pm.test('SSE contains session, delta and terminal done', function () {
            pm.expect(String(pm.response.headers.get('Content-Type')).includes('text/event-stream')).to.eql(true);
            helpers.parseSse(pm.response.text());
        });
    }
    if (spec.kind === 'detail') check('Conversation belongs to the requested identifier', json()?.data?.sessionId === variable(spec.idVariable));
    if (spec.kind === 'renamed') check('Conversation title was persisted', json()?.data?.title === 'Postman renamed conversation');
    if (spec.kind === 'otherOwnerList') check('Visitor B cannot list visitor A conversation', Array.isArray(json()?.data) && json().data.every(item => item.sessionId !== variable('visitorSessionId')));
    if (spec.kind === 'corsAllowed') check('Configured browser origin is allowed', pm.response.headers.get('Access-Control-Allow-Origin') === setting('allowedOrigin'));
    if (spec.kind === 'corsDenied') check('Unconfigured browser origin is denied', !pm.response.headers.get('Access-Control-Allow-Origin'));
    if (spec.kind === 'upload') {
        if (rejected) check('F0 overflow returns a safe failure', json()?.isSuccess === false && json()?.message === 'Document upload failed.');
        else check('Upload preserves document identity', json()?.data?.documentId === variable('documentId') && json()?.data?.status === 'accepted');
    }
    if (spec.kind === 'pipeline') {
        if (rejected) return;
        const body = pm.response.code === 200 ? json() : null;
        if (!poll(body?.completed === true && body?.document_id === variable(spec.documentVariable || 'documentId'))) return;
        check('Ingestion completed for the requested document', true);
    }
    if (spec.kind === 'search') {
        const body = json();
        const identifier = variable(spec.documentVariable || 'documentId');
        const rows = body?.results;
        if (rejected) { check('Rejected document created no searchable content', Array.isArray(rows) && rows.length === 0); return; }
        const normalize = text => String(text).toUpperCase().replace(/[^A-Z0-9]/g, '');
        const fixture = spec.fixture || {file:'native.html',marker:'Bruno Html Garden',pages:null};
        const partitions = Array.isArray(rows) ? rows.filter(row => row.documentId === identifier && row.sourceName === fixture.file).flatMap(row => row.partitions || []) : [];
        const found = Array.isArray(rows) && rows.every(row => row.documentId === identifier)
            && partitions.some(part => normalize(part.text).includes(normalize(fixture.marker)))
            && (fixture.pages === null || fixture.pages.every(page => partitions.some(part => Number(part.sectionNumber) === page && normalize(part.text).includes(normalize(fixture.pageMarkers?.[page] || fixture.marker)))));
        if (!poll(found)) return;
        check('Exact document, filename, extracted text and page numbers match', true);
    }
    if (spec.kind === 'kmUpload') check('KernelMemory accepted the selected document', json()?.documentId === variable('kernelDocumentId'));
    if (spec.kind === 'kmAsk') check('KernelMemory returned an answer', typeof json()?.text === 'string');
    if (spec.kind === 'kmAskStream') check('KernelMemory SSE answer completes without provider errors', String(pm.response.headers.get('Content-Type')).includes('text/event-stream') && kernelStreamCompletes(pm.response.text()));
    if (spec.kind === 'indexes') check('KernelMemory returned an index list', Array.isArray(json()?.results));
    if (spec.kind === 'download') check('Downloaded document is nonempty', pm.response.stream?.length > 0 || pm.response.text().length > 0);
    if (spec.kind === 'mcp') {
        const message = rpc();
        check('MCP JSON-RPC result matches the request', message?.jsonrpc === '2.0' && message?.id === spec.rpcId && message?.result !== undefined && !message?.error);
        if (spec.rpcMethod === 'tools/list') check('MCP advertises application tools', Array.isArray(message?.result?.tools) && ['web_search','read_webpage'].every(name => message.result.tools.some(tool => tool.name === name)));
        if (spec.rpcMethod === 'tools/call') check('MCP tool call succeeds', message?.result?.isError !== true);
    }
    if (spec.deletedLedger) forget(spec.deletedLedger, variable(spec.deletedVariable));
    if (spec.cleanupLedger) {
        forget(spec.cleanupLedger, variable(spec.cleanupVariable));
        if (ledger(spec.cleanupLedger).length) pm.execution.setNextRequest(pm.info.requestName);
    }
}());
