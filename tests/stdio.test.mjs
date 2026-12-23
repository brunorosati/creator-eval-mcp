import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('stdio handshake and tool discovery without stdout noise',()=>{
 const p=spawnSync(process.execPath,['src/stdio.mjs'],{cwd:new URL('../',import.meta.url),input:[JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',clientInfo:{name:'test',version:'1'},capabilities:{}}}),JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'})].join('\n')+'\n',encoding:'utf8',timeout:10000});
 assert.equal(p.status,0,p.stderr);const rows=p.stdout.trim().split('\n').map(JSON.parse);assert.equal(rows.length,2);assert.equal(rows[0].result.protocolVersion,'2025-11-25');assert.equal(rows[1].result.tools.length,4);
});
