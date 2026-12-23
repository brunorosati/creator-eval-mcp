import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
export const hash=x=>createHash('sha256').update(x).digest('hex');
export const FIELDS=['followers','engagement_pct','days_inactive','niche','relevant_captions','audience','aesthetic','comment_quality','hard_stop','creator_led'];
export const REASONS=['hard_disqualifier','followers_below_range','followers_above_range','niche_mismatch','niche_adjacent','content_mixed','audience_mismatch','engagement_low','engagement_suspicious','aesthetic_mismatch','insufficient_evidence','niche_fit'];
const decisions=['qualify','disqualify','review'];
const err=m=>{throw Error(m)};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const exact=(x,ks)=>obj(x)&&Object.keys(x).length===ks.length&&ks.every(k=>own(x,k));
const enums={niche:['core','adjacent','mismatch'],audience:['fit','wrong_age','wrong_geo','wrong_language'],aesthetic:['clean','loud'],comment_quality:['substantive','generic'],hard_stop:['clear','adult','exclusive']};
export function validateProfile(p){
 if(!exact(p,['id','bio',...FIELDS])||typeof p.id!=='string'||!/^CX-\d{3}$/.test(p.id)||typeof p.bio!=='string'||p.bio.length>500)err('profile shape');
 for(const [k,values] of Object.entries(enums))if(p[k]!==null&&!values.includes(p[k]))err('invalid '+k);
 for(const [k,max,integer] of [['followers',1000000000,true],['engagement_pct',1000,false],['days_inactive',36500,true],['relevant_captions',5,true]]){
 const v=p[k];if(v!==null&&(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max||(integer&&!Number.isSafeInteger(v))))err('invalid '+k);
 }
 if(p.creator_led!==null&&typeof p.creator_led!=='boolean')err('invalid creator_led');
 return p;
}
export function strictJSON(s){
 if(typeof s!=='string'||s.length>16000)err('invalid JSON length');
 let i=0;const ws=()=>{while(i<s.length&&/[ \n\r\t]/.test(s[i]))i++;};
 function str(){if(s[i++]!=='"')err('expected string');let start=i-1;while(i<s.length){let c=s[i++];if(c==='\\'){i++;continue;}if(c==='"')return JSON.parse(s.slice(start,i));}err('unterminated string');}
 function val(depth=0){if(depth>40)err('too deep');ws();let c=s[i];if(c==='{'){i++;ws();let seen=new Set();if(s[i]==='}'){i++;return;}while(true){ws();const k=str();if(seen.has(k))err('duplicate key');seen.add(k);ws();if(s[i++]!==':')err('expected colon');val(depth+1);ws();const x=s[i++];if(x==='}')return;if(x!==',')err('expected comma');}}
 if(c==='['){i++;ws();if(s[i]===']'){i++;return;}while(true){val(depth+1);ws();const x=s[i++];if(x===']')return;if(x!==',')err('expected comma');}}
 if(c==='"'){str();return;}const m=s.slice(i).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/);if(!m)err('invalid JSON token');i+=m[0].length;}
 val();ws();if(i!==s.length)err('trailing JSON');return JSON.parse(s);
}
export const RESULT_SCHEMA={type:'object',additionalProperties:false,required:['decision','reason','evidence'],properties:{decision:{type:'string',enum:decisions},reason:{type:'string',enum:REASONS},evidence:{type:'array',minItems:1,maxItems:10,uniqueItems:true,items:{type:'string',enum:FIELDS}}}};
const compatible={qualify:['niche_fit'],disqualify:REASONS.filter(r=>!['niche_fit','insufficient_evidence'].includes(r)),review:['insufficient_evidence']};
const needed={
 hard_disqualifier:['days_inactive','hard_stop'],followers_below_range:['followers'],followers_above_range:['followers'],niche_mismatch:['niche'],niche_adjacent:['niche','audience','aesthetic'],content_mixed:['relevant_captions'],audience_mismatch:['audience'],engagement_low:['engagement_pct'],engagement_suspicious:['comment_quality'],aesthetic_mismatch:['aesthetic'],niche_fit:['niche','relevant_captions'],insufficient_evidence:FIELDS
};
export function validateResult(x,p){
 if(!exact(x,['decision','reason','evidence'])||!decisions.includes(x.decision)||!compatible[x.decision].includes(x.reason)||!Array.isArray(x.evidence)||x.evidence.length<1||x.evidence.length>10||new Set(x.evidence).size!==x.evidence.length||x.evidence.some(k=>!FIELDS.includes(k)))err('invalid result schema');
 if(!needed[x.reason].some(k=>x.evidence.includes(k)))err('missing relevant evidence');
 if(x.decision==='review'&&!x.evidence.some(k=>p[k]===null))err('review needs missing field');
 if(x.decision!=='review'&&x.evidence.some(k=>p[k]===null))err('unknown evidence cited as fact');
 return x;
}
const result=(decision,reason,...evidence)=>({decision,reason,evidence});
const review=(...ks)=>result('review','insufficient_evidence',...ks);
const reject=(r,...ks)=>result('disqualify',r,...ks);
export function screen(p){
 validateProfile(p);
 if(p.days_inactive!==null&&p.days_inactive>60)return reject('hard_disqualifier','days_inactive');
 if(p.hard_stop!==null&&p.hard_stop!=='clear')return reject('hard_disqualifier','hard_stop');
 if(p.days_inactive===null||p.hard_stop===null)return review(...['days_inactive','hard_stop'].filter(k=>p[k]===null));
 const f=p.followers,e=p.engagement_pct;
 if(f===null)return review('followers');
 if(f<5000)return reject('followers_below_range','followers');
 if(f>120000)return reject('followers_above_range','followers');
 if(f<10000){if(e===null)return review('engagement_pct');if(e<6)return reject('followers_below_range','followers','engagement_pct');}
 if(f>80000){if(e===null)return review('engagement_pct');if(e<3)return reject('followers_above_range','followers','engagement_pct');if(p.creator_led===null)return review('creator_led');if(!p.creator_led)return reject('followers_above_range','followers','creator_led');}
 if(p.niche===null)return review('niche');
 if(p.niche==='mismatch')return reject('niche_mismatch','niche');
 if(p.relevant_captions===null)return review('relevant_captions');
 if(p.relevant_captions<2)return reject('content_mixed','relevant_captions');
 if(p.niche==='adjacent'){
 if(p.audience!==null&&p.audience!=='fit')return reject('niche_adjacent','niche','audience');
 if(p.aesthetic!==null&&p.aesthetic!=='clean')return reject('niche_adjacent','niche','aesthetic');
 if(p.audience===null||p.aesthetic===null)return review(...['audience','aesthetic'].filter(k=>p[k]===null));
 }
 if(p.audience===null)return review('audience');
 if(p.audience!=='fit')return reject('audience_mismatch','audience');
 if(e===null)return review('engagement_pct');
 if(e<1.5)return reject('engagement_low','engagement_pct');
 if(p.comment_quality===null)return review('comment_quality');
 if(p.comment_quality!=='substantive')return reject('engagement_suspicious','comment_quality');
 if(p.aesthetic===null)return review('aesthetic');
 if(p.aesthetic!=='clean')return reject('aesthetic_mismatch','aesthetic');
 return result('qualify','niche_fit','niche','relevant_captions');
}
export function naive(p){
 validateProfile(p);
 if(p.followers===null)return review('followers');
 if(p.engagement_pct===null)return review('engagement_pct');
 if(p.followers<10000)return reject('followers_below_range','followers');
 if(p.followers>80000)return reject('followers_above_range','followers');
 if(p.engagement_pct<2.5)return reject('engagement_low','engagement_pct');
 if(p.niche===null)return review('niche');
 if(p.relevant_captions===null)return review('relevant_captions');
 return result('qualify','niche_fit','niche','relevant_captions');
}
export function readDataset(){
 const profilesRaw=readFileSync(new URL('../data/profiles.json',import.meta.url),'utf8');
 const goldRaw=readFileSync(new URL('../data/gold.json',import.meta.url),'utf8');
 const policyRaw=readFileSync(new URL('../data/policy.md',import.meta.url),'utf8');
 const profiles=strictJSON(profilesRaw),gold=strictJSON(goldRaw);
 if(!Array.isArray(profiles)||!Array.isArray(gold)||profiles.length!==gold.length||profiles.length===0)err('dataset shape');
 const seen=new Set(), goldMap=new Map();
 for(const p of profiles){validateProfile(p);if(seen.has(p.id))err('duplicate case');seen.add(p.id);}
 for(const g of gold){if(!exact(g,['id','decision','reason','provenance','split'])||!seen.has(g.id)||goldMap.has(g.id)||!decisions.includes(g.decision)||!compatible[g.decision].includes(g.reason)||!['holdout','development'].includes(g.split)||g.provenance!=='author-designed synthetic policy scenario')err('invalid gold');goldMap.set(g.id,g);}
 if(goldMap.size!==seen.size)err('incomplete gold');
 return {profiles,goldMap,policyRaw,hashes:{profiles:hash(profilesRaw),gold:hash(goldRaw),policy:hash(policyRaw)}};
}
export function summarize(traces){
 const n=traces.length;const count=fn=>traces.filter(fn).length;
 const confusion=Object.fromEntries(decisions.map(d=>[d,Object.fromEntries([...decisions,'invalid'].map(k=>[k,0]))]));
 for(const t of traces)confusion[t.expected.decision][t.output?.decision??'invalid']++;
 const byClass=Object.fromEntries(decisions.map(d=>{const tp=confusion[d][d],actual=Object.values(confusion[d]).reduce((a,b)=>a+b,0),pred=decisions.reduce((x,a)=>x+confusion[a][d],0);return [d,{support:actual,precision:pred?tp/pred:null,recall:actual?tp/actual:null,f1:pred+actual?2*tp/(pred+actual):null}]}));
 const f1s=Object.values(byClass).map(x=>x.f1).filter(x=>x!==null);
 const correct=count(t=>t.output?.decision===t.expected.decision);
 return {n,correct,strict_accuracy:n?correct/n:null,reason_accuracy:n?count(t=>t.output?.reason===t.expected.reason)/n:null,valid_outputs:count(t=>!!t.output),schema_failures:count(t=>t.status==='SCHEMA_ERROR'),transport_failures:count(t=>t.status==='TRANSPORT_ERROR'),false_qualifications:count(t=>t.expected.decision!=='qualify'&&t.output?.decision==='qualify'),macro_f1:f1s.length?f1s.reduce((a,b)=>a+b,0)/f1s.length:null,confusion,by_class:byClass};
}
