import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync, renameSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash, readDataset, strictJSON, validateResult, screen, summarize } from '../src/engine.mjs';
import { makePrompt } from '../src/eval.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const journal = join(root,'results','paired');
const ds = readDataset();
const models = {openai:'gpt-6.1-terra', anthropic:'claude-haiku-4-5-20251001'};
const variables = {openai:'OPENAI_API_KEY', anthropic:'ANTHROPIC_API_KEY'};
const variants = ['minimal','rubric'];
const maxOutput = 600;
const budgetUSD = 5;
const read = path => JSON.parse(readFileSync(path,'utf8'));
const json = value => JSON.stringify(value,null,2);
const digest = value => hash(JSON.stringify(value));

export function buildPlan() {
  const profiles = ds.profiles.filter(p => ds.goldMap.get(p.id).split === 'holdout')
    .sort((a,b) => a.id.localeCompare(b.id));
  const jobs = [];
  for (const p of profiles) for (const variant of variants) for (const [provider,model] of Object.entries(models)) {
    const prompt = makePrompt(p,variant);
    // Conservative text-only allowance: one token per serialized UTF-8 byte
    // plus 2,048 framing tokens; no tools, images or external retrieval.
    const inputAllowance = Buffer.byteLength(JSON.stringify(prompt)) + 2048;
    if (inputAllowance > 10000) throw Error('Prompt exceeds input allowance');
    // USD per million tokens. Margins exceed the referenced standard rates,
    // including short-context cache writes. Amounts are integer microdollars.
    const reservation = inputAllowance * 4 + maxOutput * 10;
    jobs.push({key:[provider,variant,p.id].join('_'),id:p.id,provider,model,variant,
      prompt_hash:digest(prompt),inputAllowance,reserved_micro_usd:reservation});
  }
  if (profiles.length!==12 || jobs.length!==48) throw Error('Frozen cohort changed');
  const total = jobs.reduce((sum,j)=>sum+j.reserved_micro_usd,0);
  if(total>budgetUSD*1e6) throw Error('Planned requests exceed the shared budget');
  return {schema:1,mode:'PAIRED_SYNTHETIC_HOLDOUT',budget_usd:budgetUSD,maximum_planned_usd:total/1e6,
    prices_checked_utc:'2026-12-23',models,variants,max_output_tokens:maxOutput,hashes:ds.hashes,
    implementation:hash(['scripts/paired.mjs','src/eval.mjs','src/engine.mjs'].map(p=>readFileSync(join(root,p),'utf8')).join('\n')),jobs};
}

export function interpret(provider,body,p) {
  const open = provider==='openai';
  const choice = body.choices?.[0];
  const stop = open ? choice?.finish_reason : body.stop_reason;
  const raw = open ? choice?.message?.content : body.content?.filter(b=>b.type==='text').map(b=>b.text).join('');
  const record = {model_returned:body.model??null,usage:body.usage??null,stop:stop??null,raw:raw??null,output:null};
  if(choice?.message?.refusal || ['content_filter','refusal'].includes(stop)) return {...record,status:'REFUSAL'};
  if(['length','max_tokens'].includes(stop)) return {...record,status:'TRUNCATED'};
  if(typeof raw!=='string'||!raw.length||!['end_turn','stop','stop_sequence'].includes(stop)) return {...record,status:'MISSING_RESPONSE'};
  try {
    const output=validateResult(strictJSON(raw),p);
    const expected=screen(p);
    // Agreement with the decisive policy gate is an additional diagnostic.
    // Preserve the original prediction even when that diagnostic fails.
    const supported=expected.reason===output.reason && expected.decision===output.decision &&
      expected.evidence.every(field=>output.evidence.includes(field));
    return {...record,output,status:'OK',decisive_policy_evidence:supported};
  } catch(e) { return {...record,status:'SCHEMA_ERROR',error:e.message}; }
}

async function predict(job, prompt, profile, keys) {
  const open=job.provider==='openai';
  const url=open?'https://api.openai.com/v1/chat/completions':'https://api.anthropic.com/v1/messages';
  const headers={'content-type':'application/json',...(open?{authorization:'Bearer '+keys.openai}:
    {'x-api-key':keys.anthropic,'anthropic-version':'2023-06-01'})};
  const user={role:'user',content:prompt.user};
  const body=open?{model:job.model,messages:[{role:'system',content:prompt.system},user],
    reasoning_effort:'none',service_tier:'default',max_completion_tokens:maxOutput,store:false}:
    {model:job.model,system:prompt.system,messages:[user],max_tokens:maxOutput};
  try {
    const res=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!res.ok) {
      const status=({401:'AUTH_ERROR',403:'AUTH_ERROR',429:'RATE_LIMIT'})[res.status]??'HTTP_ERROR';
      return {status,http_status:res.status,output:null};
    }
    return interpret(job.provider,await res.json(),profile);
  } catch(e) { return {status:e.name==='TimeoutError'?'TIMEOUT':'RESPONSE_ERROR',output:null}; }
}

function saveSummary(plan) {
  const groups=[];
  for(const provider of Object.keys(models)) for(const variant of variants){
    const jobs=plan.jobs.filter(j=>j.provider===provider && j.variant===variant);
    const traces=jobs.map(j=>{
      const file=join(journal,j.key+'.json');
      const outcome=existsSync(file)?read(file):{status:existsSync(join(journal,j.key+'.reserved'))?'UNKNOWN_AFTER_DISPATCH':'UNATTEMPTED',output:null};
      return {id:j.id,expected:ds.goldMap.get(j.id),...outcome};
    });
    const attempted=traces.filter(t=>t.status!=='UNATTEMPTED');
    const valid=attempted.filter(t=>t.output);
    const latency=attempted.map(t=>t.latency_ms).filter(Number.isFinite).sort((a,b)=>a-b);
    const middle=Math.floor(latency.length/2);
    const median=latency.length%2?latency[middle]:(latency[middle-1]+latency[middle])/2;
    const counts={};
    for(const t of traces) counts[t.status]=(counts[t.status]??0)+1;
    const strict=summarize(attempted);
    strict.transport_failures=attempted.filter(t=>['AUTH_ERROR','HTTP_ERROR','RATE_LIMIT','TIMEOUT','RESPONSE_ERROR'].includes(t.status)).length;
    const nonqualifying=attempted.filter(t=>t.expected.decision!=='qualify').length;
    const usage=attempted.filter(t=>t.usage);
    groups.push({provider,variant,planned:jobs.length,attempted:attempted.length,counts,
      strict,planned_coverage:attempted.length/jobs.length,nonqualifying_expected:nonqualifying,
      false_qualification_rate:nonqualifying?strict.false_qualifications/nonqualifying:null,
      reported_usage_rows:usage.length,
      reported_input_tokens:usage.reduce((n,t)=>n+(t.usage.input_tokens??t.usage.prompt_tokens??0),0),
      reported_output_tokens:usage.reduce((n,t)=>n+(t.usage.output_tokens??t.usage.completion_tokens??0),0),
      conditional_accuracy:summarize(valid).strict_accuracy,policy_evidence_supported:valid.filter(t=>t.decisive_policy_evidence).length,
      median_latency_ms:latency.length?median:null});
  }
  const path=join(journal,'summary.json');
  writeFileSync(path+'.tmp',json({mode:plan.mode,plan_hash:digest(plan),groups}));
  renameSync(path+'.tmp',path);
}

async function run() {
  const plan=buildPlan();
  const args=process.argv.slice(2);
  if(!args.length){console.log(json(plan)); return;}
  if(args.length!==1 || args[0]!=='--confirm-spend') throw Error('Use --confirm-spend for one budgeted live experiment');
  const keys=Object.fromEntries(Object.entries(variables).map(([p,v])=>[p,process.env[v]]));
  if(!keys.openai || !keys.anthropic) throw Error('Both OPENAI_API_KEY and ANTHROPIC_API_KEY are required. No requests sent.');
  mkdirSync(journal,{recursive:true});
  const lock=join(journal,'active.lock');
  writeFileSync(lock,String(process.pid),{flag:'wx',flush:true});
  try {
    const manifest=join(journal,'plan.json');
    if(!existsSync(manifest)) writeFileSync(manifest,json(plan),{flag:'wx',flush:true});
    if(digest(read(manifest))!==digest(plan)) throw Error('Frozen run differs from this version');
    for(const job of plan.jobs){
      const stem=join(journal,job.key);
      if(existsSync(stem+'.json')){
        const old=read(stem+'.json');
        if(old.key!==job.key || old.plan_hash!==digest(plan) || !existsSync(stem+'.reserved')) throw Error('Inconsistent journal');
        if(old.halted) throw Error('A prior failure stopped the experiment: '+old.status);
        continue;
      }
      const profile=ds.profiles.find(p=>p.id===job.id);
      const prompt=makePrompt(profile,job.variant);
      if(digest(prompt)!==job.prompt_hash) throw Error('Prompt changed');
      const started=new Date().toISOString();
      // Written before dispatch. An ambiguous interrupted request cannot be replayed.
      writeFileSync(stem+'.reserved',json({started,reserved_micro_usd:job.reserved_micro_usd}),{flag:'wx',flush:true});
      const began=performance.now();
      const result=await predict(job,prompt,profile,keys);
      const elapsed=Math.round(performance.now()-began);
      const tokens=result.usage?.input_tokens??result.usage?.prompt_tokens;
      const outputTokens=result.usage?.output_tokens??result.usage?.completion_tokens;
      const uncertainUsage=!Number.isSafeInteger(tokens)||tokens<0||tokens>job.inputAllowance ||
        !Number.isSafeInteger(outputTokens)||outputTokens<0||outputTokens>maxOutput;
      const providerFailure=!['OK','REFUSAL','TRUNCATED','SCHEMA_ERROR','MISSING_RESPONSE'].includes(result.status);
      const halted=providerFailure||uncertainUsage||(job.id===plan.jobs[0].id && job.variant==='minimal' && result.status!=='OK');
      const row={...job,plan_hash:digest(plan),started,latency_ms:elapsed,attempt:1,halted,...result};
      writeFileSync(stem+'.json',json(row),{flag:'wx',flush:true});
      if(halted) throw Error('Stopped at '+job.key+': '+result.status+(uncertainUsage?' (usage unverified)':''));
    }
  } finally {
    try { if(existsSync(join(journal,'plan.json')) && digest(read(join(journal,'plan.json')))===digest(plan)) saveSummary(plan); }
    finally { unlinkSync(lock); }
  }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) run().catch(e=>{console.error(e.message);process.exitCode=1;});
