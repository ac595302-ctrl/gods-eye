/** npx tsx tests/buildEval/check.ts <run folder> [--compare <earlier run folder>] — judges the saved replies again,
 * with no model or browser call. Writes results.json, results.md and (with --compare) compare.md in the run folder.
 * Exit code 1 when any check failed; with --compare, only when a check newly fails. */
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {nodeSceneSpecSchema} from '../../src/shared/nodeSceneSpec';
import {checkRun,type Check,type EvalCase,type Run} from './checks';

const here=path.join(process.cwd(),'tests/buildEval');
const config=JSON.parse(readFileSync(path.join(here,'cases.json'),'utf8')) as {model:string;effort:string;cases:EvalCase[]};
const root=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!existsSync(root)){console.error('Usage: npx tsx tests/buildEval/check.ts <run folder>');process.exit(2);}

const results:Array<{id:string;title:string;request:string;ran:boolean;checks:Check[];metrics:Record<string,unknown>;screenshots:string[];source?:string;uiProblem?:string|null}>=[];
for(const item of config.cases){
 const file=path.join(root,item.id,'run.json');
 if(!existsSync(file)){results.push({id:item.id,title:item.title,request:item.request,ran:false,checks:[],metrics:{},screenshots:[]});continue;}
 const run=JSON.parse(readFileSync(file,'utf8')) as Run&{screenshots:string[];source:string;uiProblem?:string|null};
 const base=item.base?nodeSceneSpecSchema.parse(JSON.parse(readFileSync(path.join(here,item.base),'utf8'))):undefined;
 const judged=checkRun(item,run,base);
 results.push({id:item.id,title:item.title,request:item.request,ran:true,...judged,screenshots:run.screenshots.map(name=>path.join(root,item.id,name)),source:run.source,uiProblem:run.uiProblem});
}
const count=(status:string)=>results.reduce((sum,item)=>sum+item.checks.filter(check=>check.status===status).length,0);
writeFileSync(path.join(root,'results.json'),JSON.stringify({checkedAt:new Date().toISOString(),model:config.model,effort:config.effort,results},null,1));
const mark={pass:'PASS',fail:'**FAIL**',warn:'warn',info:'info'} as const;
const cell=(value:string)=>value.replace(/\|/g,'\\|').replace(/\s+/g,' ');
const lines=['# Build eval results','',`${count('pass')} passed, ${count('fail')} failed, ${count('warn')} warnings.`,'','| case | seconds | built nodes | parts (model) | failed checks |','|---|---|---|---|---|',
 ...results.map(item=>`| ${item.id} | ${item.metrics.seconds??(item.ran?'?':'not run')} | ${(item.metrics.builtNodes as number|undefined)?.toLocaleString('en-US')??'—'} | ${item.metrics.parts??'—'} (${item.metrics.modelParts??'—'}) | ${cell(item.checks.filter(check=>check.status==='fail').map(check=>check.name).join('; ')||(item.ran?'none':'—'))} |`)];
for(const item of results){
 lines.push('',`## ${item.id} — ${item.title}`,'',`Request: “${item.request}”`,'');
 if(!item.ran){lines.push('Not run.');continue;}
 lines.push(`Metrics: \`${JSON.stringify(item.metrics)}\``,'','| check | result | detail |','|---|---|---|',...item.checks.map(check=>`| ${check.name} | ${mark[check.status]} | ${cell(check.detail).slice(0,600)} |`));
 if(item.uiProblem)lines.push('',`The app showed: ${item.uiProblem}`);
 lines.push('',`Screenshots (production build, browser, ${item.source==='real'?'real model':'STAND-IN, no model'}): ${item.screenshots.join(', ')}`);
}
writeFileSync(path.join(root,'results.md'),lines.join('\n')+'\n');
console.log(lines.slice(0,5+results.length+1).join('\n'));
console.log(`\nWritten: ${path.join(root,'results.md')}`);

// The gate for a prompt change: --compare <earlier run> lists what got worse and what got better, case by case.
// A failure the earlier run already had does not count against the change; one model run per case is one sample,
// so read the screenshots before blaming (or crediting) the prompt.
const against=process.argv.indexOf('--compare');
let worse=0;
if(against>0){
 const earlier=JSON.parse(readFileSync(path.join(path.resolve(process.argv[against+1]),'results.json'),'utf8')).results as typeof results;
 const rank={pass:0,info:0,warn:1,fail:2} as const,report=['# Compared with '+path.resolve(process.argv[against+1]),''];
 for(const item of results){
  if(!item.ran)continue;const before=earlier.find(entry=>entry.id===item.id);
  if(!before?.ran){report.push(`- ${item.id}: no earlier result`);continue;}
  const changes=item.checks.flatMap(check=>{const was=before.checks.find(entry=>entry.name===check.name);if(!was||rank[was.status]===rank[check.status])return [];if(rank[check.status]>rank[was.status]&&check.status==='fail')worse++;return [`${rank[check.status]>rank[was.status]?'WORSE':'better'}: ${check.name} (${was.status} → ${check.status})`];});
  const size=(key:string)=>`${key} ${before.metrics[key]??'—'} → ${item.metrics[key]??'—'}`;
  report.push(`- ${item.id}: ${['parts','builtNodes','seconds'].map(size).join(', ')}${changes.length?'\n  - '+changes.join('\n  - '):''}`);
 }
 report.push('',`${worse} check(s) newly failing.`);
 writeFileSync(path.join(root,'compare.md'),report.join('\n')+'\n');console.log('\n'+report.join('\n'));
 process.exit(worse?1:0);
}
process.exit(count('fail')||results.every(item=>!item.ran)?1:0);
