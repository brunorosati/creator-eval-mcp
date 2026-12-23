import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/server.mjs';

const [mode = 'stdio', endpoint] = process.argv.slice(2);
const report = JSON.parse(await readFile(new URL('../public/report.json', import.meta.url)));
const sdk = JSON.parse(await readFile(new URL('../node_modules/@modelcontextprotocol/sdk/package.json', import.meta.url)));
const client = new Client({name: 'creator-eval-acceptance', version: '1.0.0'});
const evidence = {timestamp: new Date().toISOString(), client: sdk.name, version: sdk.version, mode, calls: {}};
let server;
try {
  let transport;
  if (mode === 'stdio') {
    transport = new StdioClientTransport({command: process.execPath, args: [fileURLToPath(new URL('../src/stdio.mjs', import.meta.url))]});
  } else {
    let url;
    if (mode === 'loopback') {
      server = createApp();
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      url = new URL('/mcp', 'http://127.0.0.1:' + server.address().port);
    } else if (mode === 'remote' && endpoint) {
      url = new URL(endpoint);
      assert.equal(url.protocol, 'https:');
      evidence.endpoint = url.href;
    } else { throw Error('Use stdio, loopback or remote HTTPS_ENDPOINT'); }
    transport = new StreamableHTTPClientTransport(url);
  }
  await client.connect(transport);
  evidence.server = client.getServerVersion();
  evidence.tools = (await client.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(evidence.tools, ['evaluation_summary','get_case','list_cases','screen_case']);
  for (const name of evidence.tools) {
    const args = ['get_case','screen_case'].includes(name) ? {case_id:'CX-101'} : {};
    const reply = await client.callTool({name, arguments: args});
    assert.ok(!reply.isError);
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
    evidence.calls[name] = {arguments: args, response: reply.structuredContent};
  }
  const response = name => evidence.calls[name].response;
  const profile = response('get_case').profile;
  const screened = response('screen_case');
  assert.equal(profile.id, 'CX-101');
  assert.equal(screened.case_id, profile.id);
  assert.equal(screened.result.decision, 'qualify');
  assert.deepEqual(screened.evidence, screened.result.evidence.map(field => ({field, value:profile[field]})));
  assert.deepEqual([...response('list_cases').case_ids].sort(), report.runs[0].traces.map(t=>t.id).sort());
  assert.equal(response('evaluation_summary').case_count, 36);
  assert.deepEqual(response('evaluation_summary').runs.map(run => run.metrics.correct), [16,36]);
  for (const key of ['profiles','gold','policy']) assert.equal(response('evaluation_summary').hashes[key], report.hashes[key]);
  if (mode === 'remote') {
    const baseline = JSON.parse(await readFile(new URL('../evidence/production-manifest.json', import.meta.url)));
    assert.deepEqual(response('evaluation_summary').hashes, baseline.published);
    const health = await fetch(new URL('/health', endpoint), {signal: AbortSignal.timeout(15000)});
    assert.equal(health.status, 200);
    evidence.health = await health.json();
    assert.equal(evidence.health.mode, 'SYNTHETIC_READ_ONLY');
    const published = await fetch(new URL('/report.json', endpoint), {signal: AbortSignal.timeout(15000)});
    assert.equal(published.status, 200);
    const remoteReport = await published.json();
    assert.deepEqual(remoteReport.hashes, baseline.published);
    for (const remoteRun of remoteReport.runs) {
      const local = report.runs.find(run => run.name === remoteRun.name);
      assert.deepEqual(remoteRun.traces, local.traces);
      assert.deepEqual(remoteRun.metrics, local.metrics);
    }
    evidence.report = {status: published.status, tracesCompared: remoteReport.runs.reduce((n,r)=>n+r.traces.length,0)};
  }
  evidence.status = 'PASS';
} catch (error) {
  evidence.status = 'FAILED';
  evidence.error = error.message;
  evidence.cause = error.cause?.code;
  process.exitCode = 1;
} finally {
  await client.close();
  if (server) await new Promise(resolve => server.close(resolve));
  console.log(JSON.stringify(evidence, null, 2));
}
