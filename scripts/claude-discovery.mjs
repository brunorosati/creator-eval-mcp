import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Exchange SDK control messages only. No user message or inference request.
const cli = process.platform === 'win32' ? 'claude.exe' : 'claude';
const config = {mcpServers: {creator: {type:'stdio', command:process.execPath,
  args:[fileURLToPath(new URL('../src/stdio.mjs',import.meta.url))]}}};
const version = execFileSync(cli, ['--version'], {encoding:'utf8'}).trim();
const configDir = await mkdtemp(join(tmpdir(), 'creator-eval-claude-'));
const child = spawn(cli, ['--bare','-p','--verbose','--no-session-persistence','--strict-mcp-config',
  '--mcp-config',JSON.stringify(config),'--input-format','stream-json','--output-format','stream-json'],
  {env:{...process.env,CLAUDE_CONFIG_DIR:configDir,CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'},stdio:['pipe','pipe','pipe']});
const lines = createInterface({input:child.stdout});
const pending = new Map();
let index = 0;
function request(subtype) {
  const id = String(++index);
  return new Promise((resolve,reject) => {
    pending.set(id,{resolve,reject});
    child.stdin.write(JSON.stringify({type:'control_request',request_id:id,request:{subtype}})+'\n');
  });
}
lines.on('line', line=>{
  const message = JSON.parse(line);
  const entry = pending.get(message.response?.request_id);
  if (!entry || message.type !== 'control_response') return;
  pending.delete(message.response.request_id);
  if(message.response.subtype === 'success') entry.resolve(message.response.response);
  else entry.reject(Error(message.response.error));
});
const closed = once(child,'close');
child.on('close', code=>{for(const entry of pending.values()) entry.reject(Error('Claude Code exited: '+code));});
child.stderr.resume();
const timer = setTimeout(()=>child.kill(), 30000);
try {
  await request('initialize');
  let info;
  for(let attempt=0;attempt<12;attempt++){
    const status = await request('mcp_status');
    info = status.mcpServers?.find(server=>server.name === 'creator');
    if(info?.status === 'connected' || info?.status === 'failed') break;
    await new Promise(resolve=>setTimeout(resolve,400));
  }
  assert.equal(info?.status,'connected');
  const tools = info.tools?.map(tool=>tool.name).sort();
  assert.deepEqual(tools,['evaluation_summary','get_case','list_cases','screen_case']);
  console.log(JSON.stringify({timestamp:new Date().toISOString(),client:version,transport:'stdio',
    server:info.serverInfo,connection:info.status,tools,modelTurns:0,status:'PASS'},null,2));
} finally {
  clearTimeout(timer);
  child.stdin.end();
  child.kill();
  await closed;
}
