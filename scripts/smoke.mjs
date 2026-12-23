import assert from 'node:assert/strict';
import {createApp} from '../src/server.mjs';
const remote=process.argv[2];let app=null;let base=remote?.replace(/\/$/,'');
if(!base){app=createApp();await new Promise(r=>app.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.address().port;}
const h={'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'};
async function rpc(method,params,id){const r=await fetch(base+'/mcp',{method:'POST',headers:h,body:JSON.stringify({jsonrpc:'2.0',method,params,...(id===undefined?{}:{id})}),signal:AbortSignal.timeout(15000)});if(id===undefined){assert.equal(r.status,202);return;}assert.equal(r.status,200);const j=await r.json();assert.equal(j.id,id);assert.ok(j.result,JSON.stringify(j));return j.result;}
try{
 const health=await fetch(base+'/health',{signal:AbortSignal.timeout(15000)});assert.equal(health.status,200);assert.equal((await health.json()).mode,'SYNTHETIC_READ_ONLY');
 const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'smoke',version:'1.0'}},1);assert.equal(init.protocolVersion,'2025-11-25');
 await rpc('notifications/initialized',{},undefined);
 const list=await rpc('tools/list',{},2);assert.equal(list.tools.length,4);
 const ids=await rpc('tools/call',{name:'list_cases',arguments:{}},3);assert.equal(ids.structuredContent.case_ids.length,36);
 const one=await rpc('tools/call',{name:'screen_case',arguments:{case_id:'CX-101'}},4);assert.equal(one.structuredContent.result.decision,'qualify');
 const summary=await rpc('tools/call',{name:'evaluation_summary',arguments:{}},5);assert.equal(summary.structuredContent.case_count,36);
 console.log(JSON.stringify({status:'PASS',target:base,checks:['health','initialize','notification','tools/list','list_cases','screen_case','evaluation_summary']},null,2));
}finally{if(app)await new Promise(r=>app.close(r));}

