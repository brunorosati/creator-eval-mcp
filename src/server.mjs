import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {handleMCP,health} from './mcp.mjs';
const types={'/':'text/html; charset=utf-8','/report.json':'application/json; charset=utf-8'};
export function createApp(){
 return createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost');
   const host=req.headers.host??'';
   if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)){res.writeHead(403);res.end('Invalid host');return;}
   let out;
   if(url.pathname==='/mcp'||url.pathname==='/api/mcp'){
    const r=new Request('http://'+(req.headers.host||'localhost')+url.pathname,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:req,duplex:'half'})});
    out=await handleMCP(r);
   }else if(url.pathname==='/health'||url.pathname==='/api/health')out=health();
   else if(Object.hasOwn(types,url.pathname)&&req.method==='GET'){
    const file=url.pathname==='/'?'index.html':'report.json';
    out=new Response(await readFile(new URL('../public/'+file,import.meta.url)),{headers:{'content-type':types[url.pathname],'x-content-type-options':'nosniff','cache-control':'no-store'}});
   }else out=new Response('Not found',{status:404});
   res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
  }catch{res.writeHead(500,{'content-type':'application/json'});res.end('{"error":"Internal error"}');}
 });
}
if(process.env.NODE_ENV!=='test'&&process.argv[1]&&process.argv[1].endsWith('server.mjs'))createApp().listen(Number(process.env.PORT??3000),process.env.BIND_HOST??'127.0.0.1',()=>console.log('Creator Eval listening'));

