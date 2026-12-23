import {createInterface} from 'node:readline';
import {dispatch} from './mcp.mjs';
import {strictJSON} from './engine.mjs';
const rl=createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
for await (const line of rl){
 let out;try{out=dispatch(strictJSON(line));}catch{out={jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}};}
 if(out!==null)process.stdout.write(JSON.stringify(out)+'\n');
}

