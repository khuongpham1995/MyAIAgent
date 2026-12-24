/**
 * MyAIAgent | E2E · Postman tooling
 *
 * Builds portable collections from explicit API contracts and the shared document fixtures.
 */
import { readFileSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const collectionDirectory = 'tests/E2E/Postman';
type Specification = Record<string, any>;
type Item = Record<string, any>;

export function buildCollection(root = repositoryRoot): any {
    const before = readFileSync(resolve(root, collectionDirectory, 'runtime/pre-request.js'), 'utf8');
    const after = readFileSync(resolve(root, collectionDirectory, 'runtime/post-response.js'), 'utf8');
    const streamHelpers = readFileSync(resolve(root, 'tests/E2E/Bruno/helpers/sse.cjs'), 'utf8');
    const fixtures = JSON.parse(readFileSync(resolve(root, 'tests/E2E/Bruno/fixtures/manifest.json'), 'utf8')) as Specification[];
    let number = 0;
    const folder = (name: string, item: Item[]): Item => ({ name, item });
    const urls: Record<string, string> = {gateway:'gatewayUrl',orchestrator:'orchestratorUrl',kernelMemory:'kernelMemoryUrl',mcp:'mcpUrl'};
    function request(service: string, label: string, method: string, path: string, specification: Specification = {}, body?: unknown, form?: Item[]): Item {
        const spec: Specification = {service, status:200, auth:service==='gateway'?'gateway':'service',
            internal:service!=='gateway', full:['POST','PUT','DELETE','PATCH'].includes(method), ...specification};
        const name = `${String(++number).padStart(3,'0')} ${label}`;
        const headers: Item[] = [{key:'Accept',value:spec.kind==='mcp'||spec.mcpTransport?'application/json, text/event-stream':spec.kind==='stream'||spec.kind==='kmAskStream'?'text/event-stream':'application/json'}];
        const content: Item = {method,header:headers,auth:{type:'noauth'},url:`{{${urls[service]}}}${path}`,
            description:`${label}. ${spec.internal?'Requires internal service connectivity. ':''}${spec.full?'Set runMode=full; this request may change test data or invoke a provider. ':''}${spec.public==='enabled'?'Requires publicChatEnabled=true and supplied visitor tokens. ':''}${spec.description||''}`};
        if (body !== undefined) { headers.push({key:'Content-Type',value:'application/json'}); content.body={mode:'raw',raw:JSON.stringify(body,null,2),options:{raw:{language:'json'}}}; }
        if (form) content.body={mode:'formdata',formdata:form};
        const embed = (source: string): string[] => source.replace('__REQUEST_SPEC__',JSON.stringify(spec)).replace('__SSE_HELPERS__',streamHelpers).split('\n');
        return {name,request:content,event:[{listen:'prerequest',script:{type:'text/javascript',exec:embed(before)}},{listen:'test',script:{type:'text/javascript',exec:embed(after)}}],response:[]};
    }
    const gateway = (label: string, method: string, path: string, spec: Specification = {}, body?: unknown, form?: Item[]) => request('gateway','Gateway - '+label,method,path,spec,body,form);
    const internal = (service: string, label: string, method: string, path: string, spec: Specification = {}, body?: unknown, form?: Item[]) => request(service,service+' - '+label,method,path,spec,body,form);
    const file = (key: string, name: string): Item => ({key,type:'file',src:'fixtures/'+name});
    const field = (key: string, value: string): Item => ({key,type:'text',value});
    const captureAgent = {variable:'agentId',ledger:'ownedAgents',field:'data'};
    const captureChat = {variable:'sessionId',ledger:'ownedConversations',field:'sessionId'};
    const smoke = [
        gateway('Liveness','GET','/health/live',{auth:'none',initializeRun:true}),
        gateway('Readiness','GET','/health/ready',{auth:'none'}),
        gateway('Scalar UI','GET','/scalar/kyle-ai-agent',{auth:'none',kind:'html'}),
        gateway('OpenAPI document','GET','/openapi/kyle-ai-agent.json',{auth:'none',kind:'openapi'}),
        gateway('List agents','GET','/api/admin/agents',{envelope:true}),
        gateway('Discover tools','GET','/api/admin/tools',{envelope:true}),
        gateway('List conversations','GET','/api/conversations?page=1&pageSize=20',{envelope:true}),
        gateway('Reject invalid pagination','GET','/api/conversations?page=0',{status:400,errorEnvelope:true}),
        gateway('Reject missing Entra token','GET','/api/admin/agents',{auth:'none',entraOnly:true,status:401}),
        gateway('Reject invalid Entra token','GET','/api/admin/agents',{auth:'invalid',entraOnly:true,status:401}),
        gateway('Reject unknown conversation','GET','/api/conversations/postman-nonexistent',{status:404,errorEnvelope:true}),
        gateway('Public route disabled','GET','/api/public/conversations',{auth:'none',public:'disabled',status:404}),
    ];
    const chat = [
        gateway('Create temporary agent','POST','/api/admin/agents',{status:201,envelope:true,capture:captureAgent},{name:'{{runId}}',instructions:'Reply briefly in English. Do not use tools.',isDefault:false,enabledTools:[]}),
        gateway('Reject invalid agent','POST','/api/admin/agents',{status:400,errorEnvelope:true},{name:'',instructions:'',isDefault:false,enabledTools:[]}),
        gateway('Create chat','POST','/api/chat',{envelope:true,kind:'chat',capture:captureChat,requires:['agentId']},{userMessage:'Say hello briefly.',agentId:'{{agentId}}'}),
        gateway('Follow-up chat','POST','/api/chat',{envelope:true,kind:'chat',sameSession:'sessionId',requires:['agentId','sessionId']},{userMessage:'Reply with one brief sentence.',sessionId:'{{sessionId}}',agentId:'{{agentId}}'}),
        gateway('Stream chat','POST','/sse/chat',{kind:'stream',captureStream:{variable:'streamSessionId',ledger:'ownedConversations'},requires:['agentId']},{userMessage:'Say hello briefly.',agentId:'{{agentId}}'}),
        gateway('Reject empty chat','POST','/api/chat',{status:400,errorEnvelope:true},{userMessage:''}),
        gateway('Get created conversation','GET','/api/conversations/{{sessionId}}',{full:true,envelope:true,kind:'detail',idVariable:'sessionId',requires:['sessionId']}),
        gateway('Rename created conversation','PUT','/api/conversations/{{sessionId}}/title',{status:204,requires:['sessionId']},{title:'Postman renamed conversation'}),
        gateway('Verify renamed conversation','GET','/api/conversations/{{sessionId}}',{full:true,envelope:true,kind:'renamed',requires:['sessionId']}),
        gateway('Delete created conversation','DELETE','/api/conversations/{{sessionId}}',{status:204,requires:['sessionId'],deletedLedger:'ownedConversations',deletedVariable:'sessionId'}),
        gateway('Verify deleted conversation','GET','/api/conversations/{{sessionId}}',{full:true,status:404,errorEnvelope:true,requires:['sessionId']}),
    ];
    const visitors: Item[] = [];
    const visitor = (label: string, method: string, path: string, spec: Specification = {}, body?: unknown) => gateway('Visitor - '+label,method,path,{full:true,public:'enabled',auth:'visitorA',...spec},body);
    visitors.push(
        visitor('Stream new conversation','POST','/sse/public/chat',{kind:'stream',captureStream:{variable:'visitorSessionId',ledger:'ownedVisitorConversations'}},{userMessage:'Say hello briefly.'}),
        visitor('List own conversations','GET','/api/public/conversations?page=1&pageSize=20',{envelope:true}),
        visitor('Get own conversation','GET','/api/public/conversations/{{visitorSessionId}}',{envelope:true,kind:'detail',idVariable:'visitorSessionId',requires:['visitorSessionId']}),
        visitor('Rename own conversation','PUT','/api/public/conversations/{{visitorSessionId}}/title',{status:204,requires:['visitorSessionId']},{title:'Postman renamed conversation'}),
        visitor('Verify own rename','GET','/api/public/conversations/{{visitorSessionId}}',{envelope:true,kind:'renamed',requires:['visitorSessionId']}),
        visitor('Reject invalid pagination','GET','/api/public/conversations?page=0',{status:400,errorEnvelope:true}),
        visitor('Other owner cannot list conversation','GET','/api/public/conversations',{auth:'visitorB',envelope:true,kind:'otherOwnerList',requires:['visitorSessionId']}),
        visitor('Other owner cannot read conversation','GET','/api/public/conversations/{{visitorSessionId}}',{auth:'visitorB',status:404,requires:['visitorSessionId']}),
        visitor('Other owner cannot rename conversation','PUT','/api/public/conversations/{{visitorSessionId}}/title',{auth:'visitorB',status:404,requires:['visitorSessionId']},{title:'Must not change'}),
        visitor('Other owner cannot delete conversation','DELETE','/api/public/conversations/{{visitorSessionId}}',{auth:'visitorB',status:404,requires:['visitorSessionId']}),
        visitor('Reject invalid visitor token','GET','/api/public/conversations',{auth:'invalid',status:401}),
        visitor('Allowed CORS origin','OPTIONS','/api/public/conversations',{auth:'none',status:204,kind:'corsAllowed'}),
        visitor('Denied CORS origin','OPTIONS','/api/public/conversations',{auth:'none',status:204,kind:'corsDenied'}),
        visitor('Delete own conversation','DELETE','/api/public/conversations/{{visitorSessionId}}',{status:204,requires:['visitorSessionId'],deletedLedger:'ownedVisitorConversations',deletedVariable:'visitorSessionId'}),
        visitor('Verify own deletion','GET','/api/public/conversations/{{visitorSessionId}}',{status:404,requires:['visitorSessionId']}),
    );
    for (const item of visitors) {
        const label = item.name as string;
        if (label.includes('CORS')) item.request.header.push({key:'Origin',value:label.includes('Allowed')?'{{allowedOrigin}}':'https://postman-denied.invalid'},
            {key:'Access-Control-Request-Method',value:'GET'},{key:'Access-Control-Request-Headers',value:'authorization'});
    }
    const documents = fixtures.map(fixture => folder('Document - '+fixture.file,[
        gateway('Upload '+fixture.file,'POST','/api/admin/documents?documentId={{documentId}}',{kind:'upload',fixture},undefined,[file('file',fixture.file)]),
        internal('kernelMemory','Pipeline '+fixture.file,'GET','/upload-status?index={{indexName}}&documentId={{documentId}}',{full:true,kind:'pipeline',fixture,status:[200,404]}),
        internal('kernelMemory','Search '+fixture.file,'POST','/search',{kind:'search',fixture},{index:'{{indexName}}',query:fixture.marker,filters:[{'__document_id':['{{documentId}}']}],minRelevance:0,limit:100}),
        internal('kernelMemory','Delete '+fixture.file,'DELETE','/documents?index={{indexName}}&documentId={{documentId}}',{fixture,status:[202,404],deletedLedger:'ownedDocuments',deletedVariable:'documentId'}),
    ]));
    const cleanup = [
        gateway('Cleanup all created conversations','DELETE','/api/conversations/{{cleanupSessionId}}',{status:[204,404],cleanupLedger:'ownedConversations',cleanupVariable:'cleanupSessionId'}),
        gateway('Cleanup all created visitor conversations','DELETE','/api/public/conversations/{{cleanupVisitorSessionId}}',{public:'enabled',auth:'visitorA',status:[204,404],cleanupLedger:'ownedVisitorConversations',cleanupVariable:'cleanupVisitorSessionId'}),
        internal('kernelMemory','Cleanup all uploaded documents','DELETE','/documents?index={{indexName}}&documentId={{cleanupDocumentId}}',{status:[202,404],cleanupLedger:'ownedDocuments',cleanupVariable:'cleanupDocumentId'}),
        gateway('Delete temporary agent','DELETE','/api/admin/agents/{{agentId}}',{status:204,requires:['agentId'],deletedLedger:'ownedAgents',deletedVariable:'agentId'}),
        gateway('Cleanup remaining temporary agents','DELETE','/api/admin/agents/{{cleanupAgentId}}',{status:[204,404],cleanupLedger:'ownedAgents',cleanupVariable:'cleanupAgentId'}),
    ];
    const orchestrator: Item[] = [
        internal('orchestrator','Liveness','GET','/health/live',{auth:'none'}),
        internal('orchestrator','Readiness','GET','/health/ready',{auth:'none'}),
        internal('orchestrator','List agents','GET','/api/agents',{envelope:true}),
        internal('orchestrator','Create temporary agent','POST','/api/agents',{status:201,envelope:true,capture:{variable:'orchestratorAgentId',ledger:'ownedOrchestratorAgents',field:'data'}},{name:'{{runId}}-internal',instructions:'Reply briefly in English. Do not use tools.',isDefault:false,enabledTools:[]}),
        internal('orchestrator','Chat','POST','/api/chat',{envelope:true,kind:'chat',capture:{variable:'orchestratorSessionId',ledger:'ownedOrchestratorConversations',field:'sessionId'},requires:['orchestratorAgentId']},{userMessage:'Say hello briefly.',userId:'{{internalUserId}}',agentId:'{{orchestratorAgentId}}'}),
        internal('orchestrator','Stream chat','POST','/sse/chat',{kind:'stream',captureStream:{variable:'orchestratorStreamSessionId',ledger:'ownedOrchestratorConversations'},requires:['orchestratorAgentId']},{userMessage:'Say hello briefly.',userId:'{{internalUserId}}',agentId:'{{orchestratorAgentId}}'}),
        internal('orchestrator','List conversations','GET','/api/conversations?userId={{internalUserId}}&page=1&pageSize=20',{envelope:true}),
        internal('orchestrator','Get created conversation','GET','/api/conversations/{{orchestratorSessionId}}?userId={{internalUserId}}',{full:true,envelope:true,kind:'detail',idVariable:'orchestratorSessionId',requires:['orchestratorSessionId']}),
        internal('orchestrator','Rename created conversation','PUT','/api/conversations/{{orchestratorSessionId}}/title',{status:204,requires:['orchestratorSessionId']},{userId:'{{internalUserId}}',title:'Postman renamed conversation'}),
        internal('orchestrator','Delete created conversation','DELETE','/api/conversations/{{orchestratorSessionId}}?userId={{internalUserId}}',{status:204,requires:['orchestratorSessionId'],deletedLedger:'ownedOrchestratorConversations',deletedVariable:'orchestratorSessionId'}),
        internal('orchestrator','Cleanup created conversations','DELETE','/api/conversations/{{cleanupOrchestratorSessionId}}?userId={{internalUserId}}',{status:[204,404],cleanupLedger:'ownedOrchestratorConversations',cleanupVariable:'cleanupOrchestratorSessionId'}),
        internal('orchestrator','Delete temporary agent','DELETE','/api/agents/{{orchestratorAgentId}}',{status:204,requires:['orchestratorAgentId'],deletedLedger:'ownedOrchestratorAgents',deletedVariable:'orchestratorAgentId'}),
        internal('orchestrator','Cleanup temporary agents','DELETE','/api/agents/{{cleanupOrchestratorAgentId}}',{status:[204,404],cleanupLedger:'ownedOrchestratorAgents',cleanupVariable:'cleanupOrchestratorAgentId'}),
    ];
    const kernelMemory: Item[] = [
        internal('kernelMemory','Root health','GET','/',{auth:'none'}),
        internal('kernelMemory','Health','GET','/health',{auth:'none'}),
        internal('kernelMemory','Liveness','GET','/health/live',{auth:'none'}),
        internal('kernelMemory','Readiness','GET','/health/ready',{auth:'none'}),
        internal('kernelMemory','List indexes','GET','/indexes',{kind:'indexes'}),
        internal('kernelMemory','Upload native document directly','POST','/upload',{status:202,kind:'kmUpload',newDocument:true,documentVariable:'kernelDocumentId'},undefined,[file('files','native.html'),field('index','{{indexName}}'),field('documentId','{{kernelDocumentId}}')]),
        internal('kernelMemory','Check direct upload status','GET','/upload-status?index={{indexName}}&documentId={{kernelDocumentId}}',{full:true,kind:'pipeline',documentVariable:'kernelDocumentId',requires:['kernelDocumentId'],status:[200,404]}),
        internal('kernelMemory','Search direct upload','POST','/search',{kind:'search',documentVariable:'kernelDocumentId',requires:['kernelDocumentId']},{index:'{{indexName}}',query:'Bruno Html Garden',filters:[{'__document_id':['{{kernelDocumentId}}']}],minRelevance:0,limit:100}),
        internal('kernelMemory','Ask direct upload','POST','/ask',{kind:'kmAsk',requires:['kernelDocumentId']},{index:'{{indexName}}',question:'Summarize this document briefly.',filters:[{'__document_id':['{{kernelDocumentId}}']}],stream:false}),
        internal('kernelMemory','Stream an answer','POST','/ask',{kind:'kmAskStream',requires:['kernelDocumentId']},{index:'{{indexName}}',question:'Summarize this document briefly.',filters:[{'__document_id':['{{kernelDocumentId}}']}],stream:true}),
        internal('kernelMemory','Download direct upload','GET','/download?index={{indexName}}&documentId={{kernelDocumentId}}&filename=native.html',{full:true,kind:'download',requires:['kernelDocumentId']}),
        internal('kernelMemory','Delete direct upload','DELETE','/documents?index={{indexName}}&documentId={{kernelDocumentId}}',{status:[202,404],requires:['kernelDocumentId'],deletedLedger:'ownedDocuments',deletedVariable:'kernelDocumentId'}),
        internal('kernelMemory','Delete disposable index only','DELETE','/indexes?index={{disposableIndexName}}',{status:202,deleteIndex:true,description:'Skipped unless disposableIndexName is explicitly set to a separate postman-* index. Never targets indexName.'}),
        internal('kernelMemory','Cleanup remaining documents','DELETE','/documents?index={{indexName}}&documentId={{cleanupDocumentId}}',{status:[202,404],cleanupLedger:'ownedDocuments',cleanupVariable:'cleanupDocumentId'}),
    ];
    const mcp: Item[] = [
        internal('mcp','Liveness','GET','/health/live',{auth:'none'}),
        internal('mcp','Readiness','GET','/health/ready',{auth:'none'}),
    ];
    function mcpRequest(label: string, path: string, method: string, params?: unknown, full = false) {
        const body: Specification = {jsonrpc:'2.0',id:1,method};
        if (params !== undefined) body.params=params;
        const item=internal('mcp',label,'POST',path,{full,kind:'mcp',rpcId:1,rpcMethod:method},body);
        item.request.header.push({key:'MCP-Protocol-Version',value:'2025-11-25'});
        return item;
    }
    mcp.push(
        mcpRequest('Initialize stateless protocol','/mcp','initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'MyAIAgent-Postman',version:'1.0.0'}}),
        internal('mcp','Initialized notification','POST','/mcp',{full:false,mcpTransport:true,status:202},{jsonrpc:'2.0',method:'notifications/initialized'}),
        mcpRequest('List tools','/mcp','tools/list'),
        mcpRequest('Ping','/mcp','ping'),
        mcpRequest('Root compatibility list tools','/','tools/list'),
        internal('mcp','Stateless GET is unsupported','GET','/mcp',{status:405,mcpTransport:true}),
        internal('mcp','Stateless DELETE is unsupported','DELETE','/mcp',{status:405,mcpTransport:true,full:false}),
        mcpRequest('Call web_search','/mcp','tools/call',{name:'web_search',arguments:{query:'{{webSearchQuery}}',top:3}},true),
        mcpRequest('Call read_webpage','/mcp','tools/call',{name:'read_webpage',arguments:{url:'{{webPageUrl}}'}},true),
    );
    for(const item of mcp) if(item.request.url.includes('/mcp') && !item.request.header.some((header: Item)=>header.key==='MCP-Protocol-Version')) item.request.header.push({key:'MCP-Protocol-Version',value:'2025-11-25'});
    const variableNames=['runId','agentId','sessionId','streamSessionId','visitorSessionId','documentId','kernelDocumentId','orchestratorAgentId','orchestratorSessionId','orchestratorStreamSessionId'];
    const ledgerNames=['ownedAgents','ownedConversations','ownedVisitorConversations','ownedDocuments','ownedOrchestratorAgents','ownedOrchestratorConversations'];
    return {info:{_postman_id:'2f3c3418-6372-4bfe-a184-1d6f9b2c9578',name:'MyAIAgent - Full API',schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
        description:'Import Local or Staging environment. Default runMode=smoke is read-only. Set runMode=full for mutations and paid provider calls. Internal endpoints require internalServicesEnabled=true and reachable local/VNET URLs. Visitor scenarios require publicChatEnabled=true and two valid tokens with distinct subjects. Set the Postman working directory to the extracted bundle directory (or tests/E2E/Bruno) for fixtures. Run in order; identifiers are captured for follow-up and exact cleanup. Skipped optional requests are not verified. Read README.md before a full run.'},
        auth:{type:'noauth'},protocolProfileBehavior:{followRedirects:false},
        variable:[...variableNames.map(key=>({key,value:'',type:'string'})),...ledgerNames.map(key=>({key,value:'[]',type:'string'}))],
        item:[folder('Gateway',[folder('Smoke and documentation',smoke),folder('Agents, chat and conversations',chat),folder('Visitors and CORS',visitors),folder('Documents and OCR',documents),folder('Cleanup',cleanup)]),folder('Orchestrator',orchestrator),folder('KernelMemory',kernelMemory),folder('McpServer',mcp)]};
}

export function buildEnvironment(stage: 'local' | 'staging'): any {
    const local=stage==='local';
    const values: Record<string,string> = {
        gatewayUrl:local?'http://localhost:5200':'https://myaiagent-staging-gateway.purpleisland-a66ae1a7.southeastasia.azurecontainerapps.io',
        orchestratorUrl:local?'http://localhost:5100':'',kernelMemoryUrl:local?'http://localhost:5227':'',mcpUrl:local?'http://localhost:5255':'',
        gatewayAuthMode:local?'development':'entra',runMode:'smoke',internalServicesEnabled:String(local),publicChatEnabled:'false',
        indexName:'myaiagent-test',ocrTier:'F0',allowedOrigin:'http://localhost:3000',internalUserId:'postman-internal-test-user',
        orchestratorAuthHeader:'Authorization',kernelMemoryAuthHeader:'Authorization',mcpAuthHeader:'Authorization',
        disposableIndexName:'',webSearchQuery:'Azure Document Intelligence supported formats',webPageUrl:'https://learn.microsoft.com',
        entraTenantId:'28a1fae6-ad78-4896-b931-f078a8e93fe9',entraAudience:'e75d6ce6-0b45-464a-a2d6-2b1519eafe56',
    };
    const secrets=['accessToken','visitorTokenA','visitorTokenB','orchestratorServiceKey','kernelMemoryServiceKey','mcpServiceKey'];
    return {name:'MyAIAgent - '+(local?'Local':'Staging'),_postman_variable_scope:'environment',
        values:[...Object.entries(values).map(([key,value])=>({key,value,enabled:true,type:'default'})),...secrets.map(key=>({key,value:'',enabled:true,type:'secret'}))]};
}

export function writeArtifacts(root=repositoryRoot, output=resolve(root,collectionDirectory), bundle=false): void {
    mkdirSync(output,{recursive:true});
    for(const [name,value] of [['MyAIAgent.postman_collection.json',buildCollection(root)],['Local.postman_environment.json',buildEnvironment('local')],['Staging.postman_environment.json',buildEnvironment('staging')]] as const) {
        writeFileSync(resolve(output,name),JSON.stringify(value,null,2)+'\n');
    }
    if(bundle) {
        copyFileSync(resolve(root,collectionDirectory,'README.md'),resolve(output,'README.md'));
        mkdirSync(resolve(output,'fixtures'),{recursive:true});
        const fixtures=JSON.parse(readFileSync(resolve(root,'tests/E2E/Bruno/fixtures/manifest.json'),'utf8')) as {file:string}[];
        for(const fixture of fixtures) copyFileSync(resolve(root,'tests/E2E/Bruno/fixtures',fixture.file),resolve(output,'fixtures',fixture.file));
    }
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
    const args=process.argv.slice(2);
    if(args.length===0) writeArtifacts();
    else if(args.length===2 && args[0]==='--bundle') writeArtifacts(repositoryRoot,resolve(args[1]),true);
    else throw new Error('Usage: node --import tsx scripts/postman/generate.ts [--bundle <output-directory>]');
}
