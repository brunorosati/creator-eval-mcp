import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, interpret } from '../scripts/paired.mjs';
import { readDataset } from '../src/engine.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const profile=readDataset().profiles.find(p=>p.id==='CX-101');
test('paired plan reserves the complete four-way grid within the shared ceiling',()=>{
  const plan=buildPlan();
  assert.equal(plan.jobs.length,48);
  assert.equal(new Set(plan.jobs.map(j=>j.key)).size,48);
  assert.equal(plan.budget_usd,5);
  for(const id of new Set(plan.jobs.map(j=>j.id))){
    const jobs=plan.jobs.filter(j=>j.id===id);
    assert.equal(jobs.length,4);
    for(const variant of plan.variants) assert.equal(new Set(jobs.filter(j=>j.variant===variant).map(j=>j.prompt_hash)).size,1);
  }
  assert.equal(plan.jobs.reduce((s,j)=>s+j.reserved_micro_usd,0),plan.maximum_planned_usd*1e6);
  assert.ok(plan.maximum_planned_usd<plan.budget_usd);
});
test('a valid contradictory prediction stays visible to the scorer',()=>{
  const wrong={decision:'disqualify',reason:'engagement_low',evidence:['engagement_pct']};
  const result=interpret('openai',{choices:[{finish_reason:'stop',message:{content:JSON.stringify(wrong)}}]},profile);
  assert.deepEqual(result.output,wrong);
  assert.equal(result.decisive_policy_evidence,false);
});
test('refusal, truncation and invalid text stay separate',()=>{
  assert.equal(interpret('openai',{choices:[{finish_reason:'stop',message:{refusal:'declined'}}]},profile).status,'REFUSAL');
  assert.equal(interpret('anthropic',{stop_reason:'max_tokens',content:[]},profile).status,'TRUNCATED');
  assert.equal(interpret('anthropic',{stop_reason:'end_turn',content:[{type:'text',text:'prose'}]},profile).status,'SCHEMA_ERROR');
});
function fixture(response) {
  const dir=mkdtempSync(join(tmpdir(),'creator-eval-unit-'));
  for(const sub of ['scripts','src','data']) cpSync(join(root,sub),join(dir,sub),{recursive:true});
  writeFileSync(join(dir,'fixture.mjs'),`
    import {appendFileSync} from 'node:fs';
    globalThis.fetch=async(url,options)=>{
      appendFileSync('requests.txt',new URL(url).host+'\\n');
      const body=JSON.parse(options.body);
      if(!['https://api.openai.com','https://api.anthropic.com'].includes(new URL(url).origin))throw Error('Unexpected endpoint');
      ${response}
    };
  `);
  const run=()=>spawnSync(process.execPath,['--import','./fixture.mjs','scripts/paired.mjs','--confirm-spend'],{
    cwd:dir,encoding:'utf8',env:{...process.env,OPENAI_API_KEY:'unit-test',ANTHROPIC_API_KEY:'unit-test'}});
  return {dir,run,count:()=>readFileSync(join(dir,'requests.txt'),'utf8').trim().split('\n').length};
}
test('authentication failure stops after one simulated request across invocations',()=>{
  const f=fixture("return new Response('{}',{status:401});");
  assert.equal(f.run().status,1);
  assert.equal(f.run().status,1);
  assert.equal(f.count(),1);
  const summary=JSON.parse(readFileSync(join(f.dir,'results/paired/summary.json')));
  assert.equal(summary.groups[0].counts.AUTH_ERROR,1);
  assert.equal(summary.groups[0].counts.UNATTEMPTED,11);
  assert.equal(summary.groups[0].strict.strict_accuracy,0);
});
test('completed simulated run resumes with zero repeated charges',()=>{
  const f=fixture(`
    const raw=JSON.stringify({decision:'qualify',reason:'niche_fit',evidence:['niche']});
    const open=url.includes('openai.com');
    return Response.json(open?{model:body.model,usage:{prompt_tokens:80,completion_tokens:25},
      choices:[{finish_reason:'stop',message:{content:raw}}]}:
      {model:body.model,usage:{input_tokens:80,output_tokens:25},stop_reason:'end_turn',content:[{type:'text',text:raw}]});
  `);
  const result=f.run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(f.run().status,0);
  assert.equal(f.count(),48);
  const files=readdirSync(join(f.dir,'results/paired'));
  assert.equal(files.filter(name=>name.endsWith('.reserved')).length,48);
});
test('dataset loading rejects a duplicated fixture key on the actual file path',()=>{
  const dir=mkdtempSync(join(tmpdir(),'creator-eval-fixture-'));
  for(const sub of ['src','data']) cpSync(join(root,sub),join(dir,sub),{recursive:true});
  const path=join(dir,'data/profiles.json');
  writeFileSync(path,readFileSync(path,'utf8').replace('"followers":','"followers": 1, "followers":'));
  assert.throws(()=>execFileSync(process.execPath,['src/eval.mjs'],{cwd:dir,stdio:'pipe'}),/duplicate key/);
});
