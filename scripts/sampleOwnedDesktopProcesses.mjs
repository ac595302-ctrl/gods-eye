import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
const execute = promisify(execFile);
const option = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const samples = Number(option('samples','1')), interval = Number(option('interval','5000'));
const physical = process.argv.includes('--physical'), label = option('label','observed-workload'), output = option('output','');
if (process.platform !== 'darwin' || !Number.isInteger(samples) || samples<1 || samples>120 || interval<1000 || interval>30000) throw Error('Use macOS, 1–120 samples and 1–30 second intervals.');
const parseCPUTime = value => value.split(':').reverse().reduce((sum,part,index) => sum + Number(part)*60**index,0);
const role = (pid,root,command) => pid===root?'main':/--type=renderer(?:\s|$)/.test(command)?'renderer':/--type=gpu-process(?:\s|$)/.test(command)?'gpu':/--utility-sub-type=node\.mojom\.NodeService/.test(command)?'node-service':/--utility-sub-type=network\.mojom\.NetworkService/.test(command)?'network':/codex/.test(command)?'research-runtime':'helper';
async function inventory() {
 const {stdout}=await execute('ps',['-axo','pid=,ppid=,rss=,time=,comm='],{maxBuffer:8*1024*1024});
 const counterAt=Date.now();
 const rows=stdout.split('\n').flatMap(line=>{const match=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);return match?[{pid:Number(match[1]),parent:Number(match[2]),rssKiB:Number(match[3]),cpuSeconds:parseCPUTime(match[4]),command:match[5]}]:[];});
 const roots=rows.filter(row=>row.command.endsWith("/God's Eye Preview.app/Contents/MacOS/God's Eye Preview")&&row.command.includes('/GodsEyeDesktopBuilds/releases/'));
 if(roots.length!==1)throw Error('Expected one existing managed Preview. No app was launched or stopped.');
 const root=roots[0],owned=new Set([root.pid]);let added;
 do{added=false;for(const row of rows)if(owned.has(row.parent)&&!owned.has(row.pid)){owned.add(row.pid);added=true;}}while(added);
 const selected=rows.filter(row=>owned.has(row.pid));
 for(const row of selected){
  const args=await execute('ps',['-p',String(row.pid),'-o','args='],{maxBuffer:128*1024}).catch(()=>({stdout:''}));
  row.type=role(row.pid,root.pid,args.stdout);delete row.command;
 }
 return {rootPid:root.pid,counterAt,processes:selected};
}
const readings=[];let previous;
for(let index=0;index<samples;index++){
 if(index)await new Promise(resolve=>setTimeout(resolve,interval));
 const startedAt=new Date().toISOString(),current=await inventory();
 const seconds=previous?(current.counterAt-previous.time)/1000:null;
 for(const row of current.processes){
  const prior=previous?.value.processes.find(value=>value.pid===row.pid);
  row.intervalCorePercent=seconds&&prior?Math.max(0,(row.cpuSeconds-prior.cpuSeconds)/seconds*100):null;
  if(physical){
   try{
    const {stdout,stderr}=await execute('vmmap',['-summary',String(row.pid)],{timeout:10000,maxBuffer:256*1024});
    const size=value=>{const match=value?.match(/([\d.]+)([KMGT])/);return match?Number(match[1])*1024**({K:1,M:2,G:3,T:4}[match[2]]):null;};
    row.footprintBytes=size(stdout.match(/^Physical footprint:\s*(.+)$/m)?.[1]);
    row.processLifetimePeakBytes=size(stdout.match(/^Physical footprint \(peak\):\s*(.+)$/m)?.[1]);
    row.allocatorBreakdownIncomplete=/incomplete|incorrect|Can't examine/.test(stdout+stderr);
   }catch{row.footprintBytes=null;row.processLifetimePeakBytes=null;row.allocatorBreakdownIncomplete=true;}
  }
 }
 const reading={label,index,startedAt,completedAt:new Date().toISOString(),...current};readings.push(reading);
 previous={time:current.counterAt,value:current};console.log(JSON.stringify(reading));
}
if(output)await writeFile(output,JSON.stringify({schemaVersion:1,logicalCPUs:os.availableParallelism(),method:'Read-only ps CPU-time/RSS and optional macOS vmmap footprint; no UI automation, forced GC, private content, process termination or account access.',limits:'RSS excludes compressed allocations. Lifetime peaks are not contemporaneous totals. Footprint samples are sequential; allocator breakdown may be incomplete. These observations do not alone prove or repair a leak.',readings},null,2));
