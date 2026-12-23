import {readDataset,screen,validateResult,strictJSON} from './engine.mjs';
import {report} from './eval.mjs';
const ds=readDataset(), index=new Map(ds.profiles.map(p=>[p.id,p])), cached=report();
const versions=['2025-11-25','2025-06-18','2025-03-26'];
const argsSchema={type:'object',properties:{case_id:{type:'string',pattern:'^CX-[0-9]{3}$'}},required:['case_id'],additionalProperties:false};
const empty={type:'object',properties:{},additionalProperties:false};
export const tools=[
 {name:'list_cases',description:'List fictional creator screening cases. Synthetic examples, not actual influencers.',inputSchema:empty,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'get_case',description:'Read one synthetic creator profile, without the expected label. Evidence only.',inputSchema:argsSchema,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'screen_case',description:'Apply the deterministic fictional fragrance campaign screening policy to a synthetic case. Not an LLM, not a real influencer assessment.',inputSchema:argsSchema,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
 {name:'evaluation_summary',description:'Explain reproducible synthetic policy-fixture benchmark metrics, including naive baseline, strict accuracy and failure counts. Not real-world model performance.',inputSchema:empty,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
];
const response=(id,result)=>({jsonrpc:'2.0',id,result});
const rpcError=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
function call(name,args){
 if(!object(args))throw Error('Arguments must be an object');
 if(name==='list_cases'||name==='evaluation_summary'){
  if(Object.keys(args).length)throw Error('Unexpected argument');
  if(name==='list_cases')return {mode:'SYNTHETIC',case_ids:[...index.keys()].sort()};
  return {mode:cached.mode,warning:cached.warning,case_count:cached.case_count,hashes:cached.hashes,runs:cached.runs.map(({name,metrics,holdout})=>({name,metrics,holdout}))};
 }
 if(!['get_case','screen_case'].includes(name))throw Error('Unknown tool');
 if(Object.keys(args).length!==1||typeof args.case_id!=='string'||!index.has(args.case_id))throw Error('Unknown or malformed case_id');
 const p=index.get(args.case_id);
 if(name==='get_case')return {mode:'SYNTHETIC',profile:p};
 const result=validateResult(screen(p),p);
 return {mode:'DETERMINISTIC_SYNTHETIC',case_id:p.id,result,evidence:result.evidence.map(field=>({field,value:p[field]})),policy_hash:ds.hashes.policy};
}
export function dispatch(m){
 if(!object(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string'||(Object.hasOwn(m,'id')&&!(typeof m.id==='string'||typeof m.id==='number'&&Number.isFinite(m.id))))return rpcError(null,-32600,'Invalid Request');
 const id=m.id,notification=!Object.hasOwn(m,'id');
 if(notification)return null;
 const p=m.params??{};
 switch(m.method){
 case 'initialize':if(!object(p)||typeof p.protocolVersion!=='string'||!object(p.capabilities)||!object(p.clientInfo))return rpcError(id,-32602,'Invalid initialize params');
  return response(id,{protocolVersion:versions.includes(p.protocolVersion)?p.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:'creator-eval-mcp',version:'2.0.0'},instructions:'Read-only synthetic creator evaluation. No private data, model calls or external actions.'});
 case 'ping':return response(id,{});
 case 'tools/list':return response(id,{tools});
 case 'tools/call':if(!object(p)||typeof p.name!=='string')return rpcError(id,-32602,'Invalid tool params');
  if(!tools.some(t=>t.name===p.name))return rpcError(id,-32602,'Unknown tool');
  try{const result=call(p.name,p.arguments??{});return response(id,{content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,isError:false});}
  catch(e){return response(id,{content:[{type:'text',text:e.message}],isError:true});}
 default:return rpcError(id,-32601,'Method not found');
 }
}
const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
async function boundedBody(request){
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>16000))throw Error('body too large');
 if(!request.body)return '';
 let size=0;const reader=request.body.getReader(),chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16000){await reader.cancel();throw Error('body too large');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
export async function handleMCP(req){
 const origin=req.headers.get('origin');
 // This API is intended for server-to-server clients, not browser cross-origin requests.
 if(origin&&origin!==new URL(req.url).origin)return json({error:'Origin not allowed'},403);
 if(req.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST','cache-control':'no-store'}});
 const accept=req.headers.get('accept')??'';
 if(!accept.includes('application/json')||!accept.includes('text/event-stream'))return json({error:'Accept must include application/json and text/event-stream'},406);
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))return json({error:'JSON required'},415);
 const v=req.headers.get('mcp-protocol-version');
 if(v&&!versions.includes(v))return json(rpcError(null,-32600,'Unsupported MCP protocol version'),400);
 let raw;try{raw=await boundedBody(req);}catch{return json(rpcError(null,-32700,'Invalid or oversized body'),413);}
 let msg;try{msg=strictJSON(raw);}catch{return json(rpcError(null,-32700,'Parse error'),400);}
 const out=dispatch(msg);return out===null?new Response(null,{status:202,headers:{'cache-control':'no-store'}}):json(out);
}
export function health(){return json({status:'ok',version:'2.0.0',mode:'SYNTHETIC_READ_ONLY',case_count:ds.profiles.length});}

