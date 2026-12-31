import fs from 'node:fs/promises';
import path from 'node:path';
import { flameReport } from './flameGraph.mjs';
import { summarize } from './previewComparison.mjs';

const load = async filename => JSON.parse(await fs.readFile(filename,'utf8'));
export async function report(directory, previous) {
  const run = await load(path.join(directory,'run.json'));
  const baseline = previous ? await load(path.join(previous,'run.json')) : undefined;
  if(baseline) summarize(baseline);
  const {rows,warnings} = summarize(run,baseline);
  const entries = [];
  for(const visit of run.visits.filter(v=>v.file)){
    if(!/^[a-z-]+(?:-1)?\.json$/.test(visit.file)) throw Error('Unexpected trace name');
    const entry = await load(path.join(directory,visit.file));
    entry.label = entry.label.replace(/-1$/,'').replaceAll('-', ' ').replace(/\b[a-z]/g, s=>s.toUpperCase());
    entries.push(entry);
  }
  const write = (file,data)=>fs.writeFile(path.join(directory,file),data,{mode:0o600});
  await write('flames.html',flameReport(entries));
  const mib = n=>(n/1048576).toFixed(2);
  const table = ['# Packaged preview performance','',run.fixture,'',
    'Archive SHA-256 `'+run.archiveSHA256+'`', '',
    'Launcher visible in '+run.launcherMs+' ms. Renderer task time includes navigation and 800 ms of observation. First visits include sampling overhead. Warm values are medians of subsequent visits. A route change does not establish data readiness.', '',
    '| View | First task ms | Warm task ms | Prior warm ms |','|---|---:|---:|---:|',
    ...rows.map(r=>'| '+r.name+' | '+r.firstMs+' | '+r.warmMs+' | '+(r.prior??'—')+' |'),'',
    '## Retention and disk','',
    (run.collect?'Forced collection at checkpoints.':'Natural collection.')+' Every round returns to Notepad. Disk counters cover matched Electron processes present at consecutive checkpoints. Profile size is a separate measure. Missing counters are unknown.','',
    '| Checkpoint | JS heap MiB | Nodes | Listeners | Profile MiB | Read MiB | Write MiB | Matched processes |',
    '|---|---:|---:|---:|---:|---:|---:|---:|'];
  let prior = new Map();
  for(const c of run.checkpoints){
    let read=0, written=0, matched=0;
    for(const {pid,usage} of c.processes){
      const last = prior.get(pid);
      if(!usage || !last || last.start!==usage.start) continue;
      matched++;
      read+=usage.diskReadBytes-last.diskReadBytes;
      written+=usage.diskWriteBytes-last.diskWriteBytes;
    }
    prior=new Map(c.processes.map(p=>[p.pid,p.usage]));
    table.push('| '+[c.label,mib(c.JSHeapUsedSize),c.Nodes,c.JSEventListeners,mib(c.profileBytes),
      matched?mib(read):'—',matched?mib(written):'—',matched].join(' | ')+' |');
  }
  table.push('','## Checks','',...warnings.length?warnings:['No threshold exceeded in this sample. Longer runs may reveal additional growth.']);
  await write('summary.md',table.join('\n')+'\n');
  return warnings;
}
