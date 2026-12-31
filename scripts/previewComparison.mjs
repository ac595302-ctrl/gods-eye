import assert from 'node:assert/strict';

export function summarize(run, baseline) {
  assert(run.complete && !run.errors.length, 'Incomplete or errored native run');
  if (baseline) {
    for (const key of ['os','arch','cycles','idle','viewport','collect','fixture','protocol'])
      assert.deepEqual(run[key],baseline[key], 'Incompatible profile setting '+key);
    assert.deepEqual(run.visits.map(v=>v.label),baseline.visits.map(v=>v.label),'Different scenarios');
  }
  const median = values => {
    const a = [...values].sort((x,y)=>x-y);
    return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;
  };
  const warm = (source,name) => median(source.visits.filter(v=>v.label.replace(/-\d+$/,'')===name &&
    !v.label.endsWith('-1')).map(v=>v.taskMs));
  const rows = run.visits.filter(v=>v.label.endsWith('-1')).map(v=>{
    const name = v.label.slice(0,-2);
    const warmMs = warm(run,name);
    const prior = baseline ? warm(baseline,name) : null;
    return {name,firstMs:v.taskMs,warmMs,prior,regression:prior!==null && warmMs>prior*1.25 && warmMs-prior>20};
  }).sort((a,b)=>b.warmMs-a.warmMs);
  const rounds = run.checkpoints.filter(c=>c.label.startsWith('round-'));
  const warnings = rows.filter(r=>r.regression).map(r=>r.name+' warm task time increased');
  if(run.collect && rounds.length>=3){
    for(const [key,limit] of [['JSHeapUsedSize',4*1024*1024],['JSEventListeners',50],['Nodes',500]]){
      const values = rounds.map(c=>c[key]);
      if(values.at(-1)-values[0]>limit && values.every((v,i)=>!i || v>values[i-1]))
        warnings.push(key+' grew every round after collection. Inspect retainers.');
    }
  }
  return {rows,warnings};
}
