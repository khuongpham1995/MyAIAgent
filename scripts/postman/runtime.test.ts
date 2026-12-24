/**
 * MyAIAgent | E2E · Postman tests
 *
 * Exercises generated scripts at credential, cleanup, streaming, and polling boundaries.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {buildCollection,buildEnvironment} from './generate.ts';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const require=createRequire(import.meta.url);
const {expect}=require('chai');
const flatten=(items:any[]):any[]=>items.flatMap(item=>item.item?flatten(item.item):[item]);
const requests=flatten(buildCollection(root).item);
function item(label:string):any {
    const matches=requests.filter(request=>request.name.endsWith(label));
    assert.equal(matches.length,1,label);
    return matches[0];
}
function execute(label:string,event:string,options:{environment?:Record<string,string>;data?:Record<string,string>;state?:Map<string,any>;status?:number;body?:unknown;text?:string;contentType?:string;now?:number}={}) {
    const selected=item(label);
    const state=options.state||new Map<string,any>();
    const environment=new Map<string,any>(buildEnvironment('staging').values.map((entry:any)=>[entry.key,entry.value]));
    for(const [key,value] of Object.entries(options.environment||{}))environment.set(key,value);
    const local=new Map<string,any>();
    const headers=new Map<string,string>();
    const failures:string[]=[];
    const tests:string[]=[];
    let skipped=false,next:string|undefined;
    const resolveVariable=(key:string)=>local.get(key)??options.data?.[key]??environment.get(key)??state.get(key);
    const scope=(values:Map<string,any>)=>({get:(key:string)=>values.get(key),set:(key:string,value:any)=>values.set(key,value),unset:(key:string)=>values.delete(key)});
    const pm={environment:scope(environment),collectionVariables:scope(state),
        variables:{get:resolveVariable,set:(key:string,value:any)=>local.set(key,value),replaceIn:(text:string)=>text.replace(/\{\{([^}]+)\}\}/g,(_match,key)=>key==='$guid'?'aabbccdd-1122-3344-5566-778899001122':String(resolveVariable(key)??'{{'+key+'}}'))},
        info:{requestName:selected.name,requestId:selected.name},
        request:{url:{toString:()=>selected.request.url},headers:{remove:(key:string)=>headers.delete(key.toLowerCase()),upsert:({key,value}:{key:string;value:string})=>headers.set(key.toLowerCase(),value)}},
        response:{code:options.status||200,json:()=>options.body,text:()=>options.text??JSON.stringify(options.body),headers:{get:()=>options.contentType||'application/json'}},
        execution:{skipRequest:()=>{skipped=true;},setNextRequest:(name:string)=>{next=name;}},
        expect,test:(name:string,callback:()=>void)=>{tests.push(name);try{callback();}catch{failures.push(name);}},
    };
    const script=selected.event.find((entry:any)=>entry.listen===event).script.exec.join('\n');
    runInNewContext(script,{pm,Date:{now:()=>options.now??1000000},setTimeout:(callback:()=>void)=>callback()});
    return {state,headers,failures,tests,skipped,next,resolvedUrl:pm.variables.replaceIn(selected.request.url),resolvedIndexName:resolveVariable('indexName')};
}

test('generatedArtifacts_WhenRegenerated_ShouldMatchCommittedJson',()=>{
    // Arrange
    const collection=JSON.parse(readFileSync(resolve(root,'tests/E2E/Postman/MyAIAgent.postman_collection.json'),'utf8'));
    const environments=['local','staging'] as const;

    // Act
    const generated=buildCollection(root);

    // Assert
    assert.deepEqual(collection,generated);
    for(const stage of environments){
        const filename=stage==='local'?'Local':'Staging';
        assert.deepEqual(JSON.parse(readFileSync(resolve(root,`tests/E2E/Postman/${filename}.postman_environment.json`),'utf8')),buildEnvironment(stage));
    }
});

test('preRequest_WhenSmokeMode_ShouldSkipMutationsBeforeAttachingCredentials',()=>{
    // Arrange
    const environment={accessToken:'fixture-token',runMode:'smoke'};

    // Act
    const result=execute('Gateway - Create temporary agent','prerequest',{environment});

    // Assert
    assert.equal(result.skipped,true);
    assert.equal(result.headers.has('authorization'),false);
    assert.equal(result.state.size,0);
});

test('preRequest_WhenEntraTokenMissing_ShouldFailPrerequisiteAndSkipRequest',()=>{
    // Arrange
    const environment={accessToken:'',runMode:'smoke'};

    // Act
    const result=execute('Gateway - List agents','prerequest',{environment});

    // Assert
    assert.equal(result.skipped,true);
    assert.equal(result.failures.length,1);
    assert.equal(result.headers.has('authorization'),false);
});

test('preRequest_WhenIndexIsShared_ShouldRejectDeletion',()=>{
    // Arrange
    const environment={runMode:'full',internalServicesEnabled:'true',kernelMemoryUrl:'http://127.0.0.1:9999',kernelMemoryServiceKey:'fixture-key',disposableIndexName:'myaiagent-test'};

    // Act
    const result=execute('kernelMemory - Delete disposable index only','prerequest',{environment});

    // Assert
    assert.equal(result.skipped,true);
    assert.equal(result.failures.length,1);
});

test('postResponse_WhenChatReplyInvalid_ShouldRetainCreatedIdForCleanup',()=>{
    // Arrange
    const body={isSuccess:true,data:{sessionId:'postman-created-session',reply:''}};

    // Act
    const result=execute('Gateway - Create chat','test',{body});

    // Assert
    assert.ok(result.failures.includes('Chat contains a reply and session identifier'));
    assert.equal(result.state.get('sessionId'),'postman-created-session');
    assert.deepEqual(JSON.parse(result.state.get('ownedConversations')),['postman-created-session']);
});

test('postResponse_WhenStreamTruncated_ShouldFailAndKeepRecoverableSession',()=>{
    // Arrange
    const text='event: session\ndata: {"type":"session","sessionId":"postman-stream"}\n\nevent: delta\ndata: {"type":"delta","text":"Partial reply"}\n\n';

    // Act
    const result=execute('Gateway - Stream chat','test',{text,contentType:'text/event-stream'});

    // Assert
    assert.ok(result.failures.includes('SSE contains session, delta and terminal done'));
    assert.equal(result.state.get('streamSessionId'),'postman-stream');
    assert.deepEqual(JSON.parse(result.state.get('ownedConversations')),['postman-stream']);
});

test('postResponse_WhenMcpReturnsSse_ShouldReadJsonRpcDataFrame',()=>{
    // Arrange
    const text='event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"web_search"},{"name":"read_webpage"}]}}\n\n';

    // Act
    const result=execute('mcp - List tools','test',{text,contentType:'text/event-stream'});

    // Assert
    assert.deepEqual(result.failures,[]);
    assert.ok(result.tests.includes('MCP advertises application tools'));
});

test('postResponse_WhenSecondPdfPageMissing_ShouldPollThenFailOnDeadline',()=>{
    // Arrange
    const state=new Map<string,any>([['documentId','postman-two-pages']]);
    const body={results:[{documentId:'postman-two-pages',sourceName:'scan-two-page.pdf',partitions:[{text:'Bruno Cedar Pearl',sectionNumber:1}]}]};
    const initial=execute('kernelMemory - Search scan-two-page.pdf','test',{state,body,now:1000000});

    // Act
    const expired=execute('kernelMemory - Search scan-two-page.pdf','test',{state,body,now:1130000});

    // Assert
    assert.equal(initial.next,item('kernelMemory - Search scan-two-page.pdf').name);
    assert.ok(expired.failures.includes('Document is ready within 120 seconds'));
    assert.equal(expired.next,undefined);
});


test('preRequest_WhenRunnerOverridesDisposableIndex_ShouldUseValidatedEnvironmentIndex',()=>{
    // Arrange
    const environment={runMode:'full',internalServicesEnabled:'true',kernelMemoryUrl:'http://127.0.0.1:9999',kernelMemoryServiceKey:'fixture-key',disposableIndexName:'postman-disposable-index'};

    // Act
    const result=execute('kernelMemory - Delete disposable index only','prerequest',{environment,data:{disposableIndexName:'myaiagent-test'}});

    // Assert
    assert.equal(result.skipped,false);
    assert.equal(new URL(result.resolvedUrl).searchParams.get('index'),'postman-disposable-index');
});

test('preRequest_WhenRunnerOverridesDocumentId_ShouldSendRecordedTestIdentifier',()=>{
    // Arrange
    const environment={runMode:'full',accessToken:'fixture-token'};

    // Act
    const result=execute('Gateway - Upload image.jpg','prerequest',{environment,data:{documentId:'existing-shared-document'}});

    // Assert
    assert.equal(result.skipped,false);
    assert.notEqual(result.state.get('documentId'),'existing-shared-document');
    assert.equal(new URL(result.resolvedUrl).searchParams.get('documentId'),result.state.get('documentId'));
});

test('preRequest_WhenRunnerOverridesIngestionIndex_ShouldKeepSelectedEnvironmentIndex',()=>{
    // Arrange
    const environment={runMode:'full',internalServicesEnabled:'true',kernelMemoryUrl:'http://127.0.0.1:9999',kernelMemoryServiceKey:'fixture-key',indexName:'myaiagent-test'};

    // Act
    const result=execute('kernelMemory - Upload native document directly','prerequest',{environment,data:{indexName:'shared-other-index'}});

    // Assert
    assert.equal(result.skipped,false);
    assert.equal(result.resolvedIndexName,'myaiagent-test');
});

test('postResponse_WhenKernelMemoryStreamFailsBeforeDone_ShouldRejectErrorFrame',()=>{
    // Arrange
    const text='data: {"streamState":"error","noResult":true,"noResultReason":"Provider failure","text":""}\n\ndata: [DONE]\n\n';

    // Act
    const result=execute('kernelMemory - Stream an answer','test',{text,contentType:'text/event-stream'});

    // Assert
    assert.equal(result.failures.length,1);
});

test('postResponse_WhenKernelMemoryStreamCompletes_ShouldAcceptAnswerFrames',()=>{
    // Arrange
    const text='data: {"streamState":"reset","noResult":false,"text":""}\n\ndata: {"streamState":"append","noResult":false,"text":"Answer"}\n\ndata: {"streamState":"last","noResult":false,"text":""}\n\ndata: [DONE]\n\n';

    // Act
    const result=execute('kernelMemory - Stream an answer','test',{text,contentType:'text/event-stream'});

    // Assert
    assert.deepEqual(result.failures,[]);
});


test('postResponse_WhenKernelMemoryUsesAppendFrames_ShouldAcceptPinnedProducer',()=>{
    // Arrange
    const text='data: {"streamState":"append","noResult":false,"text":"Answer"}\n\ndata: {"streamState":"append","noResult":false,"text":"","tokenUsage":[]}\n\ndata: [DONE]\n\n';

    // Act
    const result=execute('kernelMemory - Stream an answer','test',{text,contentType:'text/event-stream'});

    // Assert
    assert.deepEqual(result.failures,[]);
});
