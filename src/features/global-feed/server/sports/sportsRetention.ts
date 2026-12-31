import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { namedBackgroundWork } from '../../../../platform/process/server/backgroundWork';
import { yieldToForeground } from '../../../../server/foregroundPriority';
import type { SportsLeagueConfig, SportsMatch } from './service';
import { retainSportsMatches, sportsKeys } from './sportsMemory';
import { sportsDigest } from '../../../../platform/memory/server/sources/sportsSections';

type Work = { bytes:number; league:SportsLeagueConfig; match:SportsMatch };
/** The board is a quick read even if every event is new. One writer per
 * server yields between games. Duplicate responses share a pending save.
 * A foreground detail always verifies its own complete transaction. */
export function sportsRetention(memory?:()=>IntelRuntimeStore, pause=()=>yieldToForeground({quietMs:55,maxWaitMs:500})) {
  const pending=new Map<string,Work>();
  let bytes=0, failed=0;
  let running:Promise<void>|undefined;
  async function processQueue() {
    while (pending.size) {
      await pause();
      const [id,item]=pending.entries().next().value!;
      try {
        await namedBackgroundWork('sports-retention',()=>{
          retainSportsMatches(memory!(),[item.match],()=>item.league);
        });
      } catch {
        failed++;
        if (failed===1) console.warn('Some sports results could not be saved. Open the event to check its Memory status.');
      } finally { pending.delete(id);bytes-=item.bytes; }
    }
  }
  function schedule() {
    if (!running) running=processQueue().finally(()=>{ running=undefined;if(pending.size)schedule(); });
  }
  function board(matches:SportsMatch[],resolve:(match:SportsMatch)=>SportsLeagueConfig|null) {
    let queued=0;
    for(const match of matches) {
      const league=resolve(match);
      if (!memory || !league || league.id==='HOME' || !match.observation?.checkedAt || match.observation.endpoint!==league.endpoint) continue;
      const key=sportsDigest([sportsKeys.match(league,match.id),match.observation.checkedAt,match]);
      if (!pending.has(key)) {
        const size=Buffer.byteLength(JSON.stringify(match));
        if (size>262144 || pending.size>=256 || bytes+size>4*1024*1024) continue;
        bytes+=size;
        pending.set(key,{bytes:size,league,match});
      }
      queued++;
    }
    if (queued) schedule();
    return {queued,unavailable:matches.length-queued};
  }
  return {board, async settled() { while (running) await running; return {pending:pending.size,bytes,failed}; }};
}
