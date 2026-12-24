/**
 * MyAIAgent | E2E · Postman
 *
 * Applies environment prerequisites and records identifiers before sending test requests.
 */
(function () {
    const spec = __REQUEST_SPEC__;
    const setting = (name) => String(pm.environment.get(name) ?? '');
    const enabled = (name) => setting(name) === 'true';
    const runMode = setting('runMode');
    const skip = () => pm.execution.skipRequest();
    function blocked(message) {
        pm.test('Request prerequisites are configured', function () { throw new Error(message); });
        skip();
    }
    function ledger(name) {
        try { return JSON.parse(pm.collectionVariables.get(name) || '[]'); }
        catch { return []; }
    }
    if (!['smoke', 'full'].includes(runMode)) return blocked('Set runMode to smoke or full.');
    if (spec.full && runMode !== 'full') return skip();
    if (spec.internal && !enabled('internalServicesEnabled')) return skip();
    if (spec.public === 'enabled' && !enabled('publicChatEnabled')) return skip();
    if (spec.public === 'disabled' && enabled('publicChatEnabled')) return skip();
    if (spec.entraOnly && setting('gatewayAuthMode') !== 'entra') return skip();

    const rootKey = { gateway: 'gatewayUrl', orchestrator: 'orchestratorUrl', kernelMemory: 'kernelMemoryUrl', mcp: 'mcpUrl' }[spec.service];
    const root = setting(rootKey).replace(/\/$/, '');
    const endpoint = /^(https?):\/\/([^/?#]+)$/.exec(root);
    if (!endpoint || endpoint[2].includes('@') || (endpoint[1] !== 'https' && !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(endpoint[2]))) {
        return blocked('Configure a service-root HTTPS URL, or HTTP on loopback, for ' + rootKey + '.');
    }
    // Pin the destination to the selected environment before attaching credentials.
    pm.variables.set(rootKey, root);
    // Runner data must not replace the selected index or trusted-caller owner.
    pm.variables.set('indexName', setting('indexName'));
    pm.variables.set('internalUserId', setting('internalUserId'));
    pm.request.headers.remove('Authorization');
    let token = '';
    let header = 'Authorization';
    if (spec.auth === 'gateway' && setting('gatewayAuthMode') === 'entra') {
        token = setting('accessToken');
        if (!token) return blocked('Set the local secret accessToken value for Entra requests.');
        token = 'Bearer ' + token;
    } else if (spec.auth === 'visitorA' || spec.auth === 'visitorB') {
        token = setting(spec.auth === 'visitorA' ? 'visitorTokenA' : 'visitorTokenB');
        if (!token) return blocked('Configure visitorTokenA and visitorTokenB with distinct visitor subjects.');
        token = 'Bearer ' + token;
    } else if (spec.auth === 'invalid') {
        token = 'Bearer invalid-postman-token';
    } else if (spec.auth === 'service') {
        const serviceKey = { orchestrator: 'orchestratorServiceKey', kernelMemory: 'kernelMemoryServiceKey', mcp: 'mcpServiceKey' }[spec.service];
        token = setting(serviceKey);
        header = setting(spec.service + 'AuthHeader') || 'Authorization';
        if (!token && (spec.service === 'kernelMemory' || setting('gatewayAuthMode') !== 'development')) {
            return blocked('Set the local secret ' + serviceKey + ' for this internal service.');
        }
    }
    if (token) pm.request.headers.upsert({ key: header, value: token });

    if (spec.initializeRun || !pm.collectionVariables.get('runId')) {
        const guid = pm.variables.replaceIn('{{$guid}}').replace(/-/g, '');
        pm.collectionVariables.set('runId', 'postman-' + Date.now() + '-' + guid.slice(0, 10));
    }
    pm.variables.set('runId', pm.collectionVariables.get('runId'));
    if (spec.fixture || spec.newDocument) {
        const suffix = spec.fixture ? spec.fixture.file.replace(/[^a-zA-Z0-9]/g, '-') : 'internal-native-html';
        const identifier = pm.collectionVariables.get('runId') + '-' + suffix;
        const variable = spec.documentVariable || 'documentId';
        pm.collectionVariables.set(variable, identifier);
        pm.variables.set(variable, identifier);
        const known = ledger('ownedDocuments');
        if (!known.includes(identifier)) known.push(identifier);
        pm.collectionVariables.set('ownedDocuments', JSON.stringify(known));
    }
    if (spec.fixture && !['F0', 'S0'].includes(setting('ocrTier'))) return blocked('Set ocrTier to the service tier F0 or S0.');
    if (spec.cleanupLedger) {
        const known = ledger(spec.cleanupLedger);
        if (!known.length) return skip();
        pm.variables.set(spec.cleanupVariable, known[0]);
    }
    if (spec.deleteIndex) {
        const name = setting('disposableIndexName');
        if (!name) return skip();
        if (!/^postman-[a-z0-9-]+$/.test(name) || name === setting('indexName')) {
            return blocked('Index deletion requires a separate disposableIndexName beginning with postman-.');
        }
        pm.variables.set('disposableIndexName', name);
    }
    for (const variable of spec.requires || []) {
        const value = pm.collectionVariables.get(variable) || setting(variable);
        if (!value) return blocked('Run the prerequisite create/upload request first: ' + variable + '.');
        pm.variables.set(variable, value);
    }
    const url = pm.variables.replaceIn(pm.request.url.toString());
    if (!url.startsWith(root + '/') || url.includes('{{')) return blocked('Resolve required request variables before sending.');
}());
