import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Synthetic sources and an isolated Memory store. No provider or model call.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'desk-alerts-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world'),GODS_EYE_WORLD_MEMORY_KEY:'desk-alerts-test-key'});
const { IntelRuntimeStore }=await import('../src/platform/memory/server/intelRuntimeStore');
const { createAlertEngine }=await import('../src/features/alerts/server/alertEngine');
const { createAlertMemory }=await import('../src/features/alerts/server/alertMemory');
const { localAlertRefusal }=await import('../src/features/alerts/shared/alertTypes');
const { startSportsDeskAlerts, submitMarketAlert, sportsMatchReason }=await import('../src/features/alerts/server/deskAlertSources');
const { sportsKeys, sportsMemoryId }=await import('../src/features/global-feed/server/sports/sportsMemory');
const { applyQuote }=await import('../src/features/stock-desk/server/market/marketRules');
import type { SportsMatch } from '../src/features/global-feed/server/sports/service';
import type { MarketRule } from '../src/features/stock-desk/server/market/marketRules';
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
let clock=Date.now()-5000;
const file=path.join(root,'alerts.json'),engine=createAlertEngine({file,now:()=>clock});
const keeper=createAlertMemory({engine,store:()=>store,now:()=>clock});
const rule=engine.putSportsRule(null,{name:'Team final',endpoint:'basketball/nba',teamId:'1',eventId:'42',condition:'final',enabled:true,importance:'interrupt',notifyAt:'off'});
const marketId='mr_00000000-0000-4000-a000-000000000021';
const match:SportsMatch={id:'42',name:'Owls at Hawks',league:'NBA',status:'FINAL',statusDetail:'Final',venue:'Fixture court',home:{id:'1',name:'Hawks',score:'108'},away:{id:'2',name:'Owls',score:'99'}};
const notices:unknown[]=[];engine.onEvent(event=>notices.push({type:event.type,notifyAt:event.notifyAt}));
const watcher=startSportsDeskAlerts(engine,()=>store,async()=>({matches:[{...match,observation:{provider:'ESPN',endpoint:'basketball/nba',league:'NBA',resource:'scoreboard',scope:'current',state:'ok',count:1,checkedAt:new Date(clock).toISOString(),requestedAt:new Date(clock-5).toISOString()}}],checks:[]}),()=>clock);
try {
  assert.equal(sportsMatchReason(rule,match),null,'unobserved score never fires');
  clock+=1000;await watcher.tick();
  const sports=engine.snapshot().alerts.find(alert=>alert.desk?.desk==='sports');
  assert.ok(sports,engine.sportsRules()[0].problem);
  assert.equal(sports.desk?.objectId,sportsMemoryId(sportsKeys.match({endpoint:'basketball/nba'},'42')));
  assert.equal(sports.desk?.data.condition,'final');assert.equal(sports.tier,'interrupt');assert.ok(localAlertRefusal(sports));
  assert.deepEqual(notices,[{type:'created',notifyAt:'off'}]);
  keeper.flushNow();
  assert.ok(engine.alert(sports.id)?.memory?.objectId,'Sports alert retained in canonical Memory');
  clock+=61_000;await watcher.tick();assert.equal(engine.snapshot().alerts.length,1,'same game status fires once');

  const iso=new Date(clock).toISOString(),stock:MarketRule={id:marketId,version:1,kind:'quote',symbol:'TEST',params:{metric:'price',comparator:'above',value:15},enabled:true,origin:'operator',createdAt:iso,activeSince:iso,updatedAt:iso,state:{}};
  engine.putMarketPreference(stock.id,{importance:'digest',notifyAt:'off'});
  stock.state=applyQuote(stock,{c:16,quality:'live',source:'Fixture quote provider',marketTimestamp:clock},new Date(clock));
  const firing={id:stock.id+':1:1',ruleId:stock.id,title:'TEST price passed 15',reason:'The fixture reported 16.',symbol:'TEST'};
  const fired=submitMarketAlert(engine,store,stock,firing);assert.ok(fired);
  assert.equal(fired.alert.desk?.provider,'Fixture quote provider');assert.equal(fired.alert.tier,'digest');assert.ok(localAlertRefusal(fired.alert));
  assert.equal(submitMarketAlert(engine,store,stock,firing),null,'same source firing is idempotent');
  keeper.flushNow();assert.ok(engine.alert(fired.alert.id)?.memory?.objectId);
  engine.flushNow();
  const restored=createAlertEngine({file,now:()=>clock});assert.equal(restored.sportsRules()[0].id,rule.id);assert.equal(restored.marketPreference(stock.id).notifyAt,'off');
  assert.equal(restored.snapshot().alerts.length,2);assert.equal(submitMarketAlert(restored,store,stock,firing),null);
  assert.equal(restored.matches(100).length,0,'desk rule content cannot leave through legacy matches');
  const league=engine.putSportsRule(null,{name:'League finals',endpoint:'basketball/nba',condition:'final',enabled:true,importance:'digest',notifyAt:'off'});
  let mode:'cached'|'partial'|'current'='cached';
  const leagueWatcher=startSportsDeskAlerts(engine,()=>store,async()=>{
    const check={provider:'ESPN',endpoint:'basketball/nba',league:'NBA',resource:'scoreboard' as const,scope:'current',
      state:mode==='partial'?'partial' as const:'ok' as const,count:1,checkedAt:mode==='cached'?new Date(Date.parse(league.updatedAt)-1).toISOString():new Date(clock).toISOString()};
    return {matches:[{...match,observation:check}],checks:[check]};
  },()=>clock);
  const baseline=()=>engine.sportsRules().find(r=>r.id===league.id)?.baselined;
  try {
    await leagueWatcher.tick();assert.ok(!baseline(),'pre-rule observations cannot establish the baseline');
    clock+=61000;mode='partial';await leagueWatcher.tick();assert.ok(!baseline(),'a partial response cannot establish the baseline');
    clock+=61000;mode='current';await leagueWatcher.tick();assert.equal(baseline(),true);
    assert.equal(engine.snapshot().alerts.length,2,'existing finals are not new results');
  } finally {leagueWatcher.stop();}
} finally {watcher.stop();keeper.stop();engine.flushNow();(store as any).db.close();fs.rmSync(root,{recursive:true,force:true});}
console.log('Desk alert rule persistence, provider evidence, idempotent firings, local delivery and canonical Memory passed.');
