#!/usr/bin/env node
/** One command for the real-model Build eval:
 *   node tests/buildEval/run.mjs            all cases, one real model run each (spends Codex allowance)
 *   node tests/buildEval/run.mjs --standin  harness check only, no model call
 * Options: --cases a,b · --out <folder> · --port 3201 · --build (rebuild dist first) · --keep-data
 * --lock <folder> (or GE_HEAVY_LOCK): a lock shared with other work on this machine. It is taken (mkdir) around the build
 * and around each case's server and browser, then released, so others get a turn between cases.
 * --weekly-start <percent>: the weekly use the budget counts from, when resuming an interrupted run.
 * Owner budget rule: runs only while Codex is idle (newest session log older than 30 minutes); reads usage before,
 * every 3 runs and after; stops if weekly use rises 10 points from the start or reaches 80%. */
import {execFileSync,spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,openSync,readFileSync,readdirSync,renameSync,rmSync,rmdirSync,statSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {homedir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const args=process.argv.slice(2),flag=name=>args.includes(name),option=(name,fallback)=>{const at=args.indexOf(name);return at<0?fallback:args[at+1];};
const standin=flag('--standin'),port=Number(option('--port','3201'));
const config=JSON.parse(readFileSync(path.join(here,'cases.json'),'utf8'));
const wanted=option('--cases','')?option('--cases','').split(','):config.cases.map(item=>item.id);
const unknown=wanted.filter(id=>!config.cases.some(item=>item.id===id));if(unknown.length)stop(`Unknown case(s): ${unknown.join(', ')}`);
const stamp=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
const out=path.resolve(option('--out',path.join(repo,'../out/eval/runs',stamp+(standin?'-standin':''))));
const usageTool=process.env.GE_CODEX_USAGE||path.join(homedir(),'.claude/gods-eye-tools/codex-usage.mjs');

function stop(message){console.error(`Build eval stopped: ${message}`);process.exit(2);}
function freeGiB(){const row=execFileSync('df',['-k',repo]).toString().trim().split('\n').at(-1).split(/\s+/);return Number(row[3])/1048576;}
function newestCodexLog(){
 const root=path.join(homedir(),'.codex/sessions');let newest=0;
 const walk=(folder,depth)=>{let entries;try{entries=readdirSync(folder,{withFileTypes:true});}catch{return;}for(const entry of entries){const full=path.join(folder,entry.name);if(entry.isDirectory()&&depth<3)walk(full,depth+1);else if(/^rollout-.*\.jsonl$/.test(entry.name))newest=Math.max(newest,statSync(full).mtimeMs);}};
 walk(root,0);return newest;
}
const idleMinutes=()=>Math.round((Date.now()-newestCodexLog())/60000);
function usage(){
 if(!existsSync(usageTool))stop(`The Codex usage reader is missing (${usageTool}); a real-model run needs it.`);
 const reading=JSON.parse(execFileSync(process.execPath,[usageTool],{timeout:40000}).toString().trim().split('\n').at(-1));
 if(typeof reading.weekly!=='number')stop(`Codex usage could not be read: ${JSON.stringify(reading)}`);
 return {at:reading.at,fiveHour:reading.fiveHour,weekly:reading.weekly};
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const lockDir=option('--lock',process.env.GE_HEAVY_LOCK||'');let locked=false;
async function lock(){
 if(!lockDir||locked)return;
 for(let waited=false;;waited=true){
  try{mkdirSync(lockDir);locked=true;if(waited)console.log('Got the shared lock.');return;}catch(error){if(error.code!=='EEXIST')throw error;}
  if(!waited)console.log(`Waiting for the shared lock ${lockDir}…`);
  await sleep(30000);
 }
}
function unlock(){if(!locked)return;locked=false;try{rmdirSync(lockDir);}catch{/* already gone */}}
process.on('exit',unlock);
const portFree=()=>new Promise(resolve=>{const probe=createServer();probe.once('error',()=>resolve(false));probe.listen(port,'127.0.0.1',()=>probe.close(()=>resolve(true)));});

const promptFiles=['src/shared/nodeSceneSpec.ts','src/shared/measuredSurface.ts','src/features/neural-map/server/nodeSceneTranslator.ts'];
const git=(...argv)=>execFileSync('git',['-C',repo,...argv]).toString().trim();
const info={startedAt:new Date().toISOString(),standin,model:config.model,effort:config.effort,commit:git('rev-parse','HEAD'),
 // dist is what actually ran: rebuild (--build) after changing the prompt, or the old prompt is measured.
 promptFiles:Object.fromEntries(promptFiles.map(file=>[file,createHash('sha256').update(readFileSync(path.join(repo,file))).digest('hex').slice(0,12)])),
 promptFilesChanged:git('status','--porcelain','--',...promptFiles)||null,usage:[],cases:[],stopped:null};

if(freeGiB()<2)stop(`Only ${freeGiB().toFixed(1)} GiB free; 2 GiB is the floor.`);
const dist=path.join(repo,'dist/server.cjs');
if(flag('--build')||!existsSync(dist)){await lock();console.log('Building (npm run build)…');const built=spawnSync('npm',['run','build'],{cwd:repo,stdio:'inherit'}).status;unlock();if(built)stop('npm run build failed.');}
else{const stale=promptFiles.filter(file=>statSync(path.join(repo,file)).mtimeMs>statSync(dist).mtimeMs);if(stale.length)stop(`dist is older than ${stale.join(', ')}. Run again with --build.`);}
info.distBuiltAt=statSync(dist).mtime.toISOString();
if(!await portFree())stop(`Port ${port} is in use.`);
mkdirSync(out,{recursive:true});
// A resumed run keeps the earlier invocation's record beside the new one.
const infoFile=path.join(out,'run-info.json');if(existsSync(infoFile))renameSync(infoFile,path.join(out,`run-info.until-${stamp}.json`));
const save=()=>writeFileSync(path.join(out,'run-info.json'),JSON.stringify(info,null,1));
let start=null;
if(!standin){
 if(idleMinutes()<30)stop(`Codex was active ${idleMinutes()} minutes ago; the budget rule needs 30 idle minutes.`);
 start=usage();info.usage.push({when:'start',...start});
 const anchor=option('--weekly-start','');if(anchor){info.weeklyStart=Number(anchor);start={...start,weekly:Number(anchor)};}
 if(start.weekly>=80)stop(`Codex weekly use is already ${start.weekly}%.`);
 console.log(`Codex idle ${idleMinutes()} min; usage five-hour ${start.fiveHour}%, weekly ${start.weekly}%.`);
}
save();

const data=path.join(out,'prod-data'),log=openSync(path.join(out,'server.log'),'a'),base=`http://127.0.0.1:${port}`;
let server=null,exited=true,current=null;
/** Starts the production server on this run's scratch data and waits for the model catalog. */
async function startServer(){
 if(!exited)return;
 if(!await portFree())throw Error(`Port ${port} is in use.`);
 server=spawn(process.execPath,['dist/server.cjs'],{cwd:repo,stdio:['ignore',log,log],env:{...process.env,GODS_EYE_DATA_DIR:data,PORT:String(port),NODE_ENV:'production',GODS_EYE_RESOURCE_DIR:repo}});
 exited=false;server.on('exit',()=>{exited=true;});
 let ready=null;
 for(let at=0;at<120&&!ready&&!exited;at++){
  try{const reply=await fetch(`${base}/api/connectors/research/engines`,{signal:AbortSignal.timeout(20000)});const codex=(await reply.json()).engines?.find(item=>item.id==='codex');if(codex?.models?.length)ready=codex;}catch{/* starting */}
  if(!ready)await sleep(1000);
 }
 if(!ready)throw Error('The production server did not report a Codex model catalog. See server.log.');
 const offered=ready.models.find(item=>item.id===config.model);
 if(!standin&&!(ready.authenticated&&offered?.efforts.includes(config.effort)))throw Error(`${config.model} / ${config.effort} is not available (authenticated=${ready.authenticated}).`);
}
async function shutdown(){
 if(exited)return;server.kill('SIGTERM');
 for(let at=0;at<100&&!exited;at++)await sleep(100);
 if(!exited)server.kill('SIGKILL');
}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{current?.kill(signal);void shutdown().then(()=>process.exit(130));});

try{
 console.log(`Results: ${out}`);
 let done=0;
 for(const id of wanted){
  if(freeGiB()<2)throw Error(`Disk fell to ${freeGiB().toFixed(1)} GiB.`);
  if(!standin){
   if(idleMinutes()<30)throw Error(`Codex became active ${idleMinutes()} minutes ago.`);
   if(done&&done%3===0){const now=usage();info.usage.push({when:`after ${done} runs`,...now});console.log(`Usage after ${done}: five-hour ${now.fiveHour}%, weekly ${now.weekly}%.`);
    if(now.weekly-start.weekly>=10||now.weekly>=80)throw Error(`Codex weekly use ${now.weekly}% (start ${start.weekly}%): budget limit.`);}
  }
  await lock();
  await startServer();
  const began=Date.now();console.log(`[${done+1}/${wanted.length}] ${id}…`);
  const caseLog=openSync(path.join(out,`${id}.log`),'w');
  const status=await new Promise(resolve=>{
   current=spawn('npx',['playwright','test','-c','tests/buildEval/playwright.config.ts'],{cwd:repo,stdio:['ignore',caseLog,caseLog],env:{...process.env,GE_EVAL_CASE:id,GE_EVAL_OUT:out,GE_EVAL_BASE_URL:base,GE_EVAL_STANDIN:standin?'1':''}});
   current.on('exit',resolve);
  });
  current=null;done++;
  const seconds=Math.round((Date.now()-began)/1000);
  info.cases.push({id,captureExit:status,seconds});save();
  console.log(`    ${status?'capture FAILED (see '+id+'.log)':'captured'} in ${seconds} s`);
  // With a shared lock, nothing heavy stays running between cases, and others get a turn (they retry every 30 s).
  if(lockDir){await shutdown();unlock();if(done<wanted.length)await sleep(45000);}
 }
}catch(error){info.stopped=error.message;console.error(`Build eval stopped: ${error.message}`);}
finally{
 await shutdown();unlock();
 if(!standin&&start){try{const end=usage();info.usage.push({when:'end',...end});console.log(`Usage at end: five-hour ${end.fiveHour}%, weekly ${end.weekly}%.`);}catch{info.usage.push({when:'end',error:'unreadable'});}}
 info.finishedAt=new Date().toISOString();info.seconds=Math.round((Date.parse(info.finishedAt)-Date.parse(info.startedAt))/1000);save();
 // Only this run's own scratch data and Playwright output.
 if(!flag('--keep-data'))rmSync(data,{recursive:true,force:true});
 if(!info.cases.some(item=>item.captureExit))rmSync(path.join(out,'.playwright'),{recursive:true,force:true});
}
const checked=spawnSync('npx',['tsx','tests/buildEval/check.ts',out],{cwd:repo,stdio:'inherit'});
console.log(`Finished in ${info.seconds} s. ${out}`);
process.exit(info.stopped?2:checked.status||(info.cases.some(item=>item.captureExit)?1:0));
