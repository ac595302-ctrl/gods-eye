import { namedBackgroundWork } from '../../../platform/process/server/backgroundWork';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { MarketRule, MarketRuleFiring } from '../../stock-desk/server/market/marketRules';
import { readSportsScoreboard, resolveSportsLeague, type SportsMatch } from '../../global-feed/server/sports/service';
import { retainSportsMatches, sportsKeys } from '../../global-feed/server/sports/sportsMemory';
import type { SportsAlertRule } from '../shared/alertTypes';
import type { AlertEngine } from './alertEngine';
import { alertParentSourcesAllowAlerts } from './alertMemory';

/** Only source objects that currently grant access can be used as retained alert parents. */
export function deskParentAllowed(store: IntelRuntimeStore, objectId: string): boolean {
  try {
    const [parent] = store.parentRecordPolicies([objectId],{completeSourceBudget:128});
    return !!parent?.live && alertParentSourcesAllowAlerts(parent.sources);
  } catch { return false; }
}

/** The Stock Desk runner remains the only evaluator. Its post-check snapshot is the evidence for this firing. */
export function submitMarketAlert(engine: AlertEngine, store: IntelRuntimeStore, rule: MarketRule, firing: MarketRuleFiring, recovered=false) {
  const { state } = rule;
  const preference={...engine.marketPreference(rule.id),...(recovered?{notifyAt:'off' as const}:{})};
  const objectId = rule.kind === 'news' ? state.latest?.id : rule.kind === 'filing' ? state.latest?.objectId : state.instrumentObjectId;
  // A canonical news or filing receipt can be withdrawn or restricted. No copied headline escapes this check.
  const sourceBound=rule.kind==='news'||rule.kind==='filing';
  if(sourceBound && (!objectId || !deskParentAllowed(store,objectId))) {
    return engine.raiseDesk(rule.id,rule.symbol,preference,{title:`${rule.symbol} · Stock Desk rule matched`,ref:{desk:'stock',firingId:firing.id,observedAt:state.checkedAt||new Date().toISOString(),provider:'Stock Desk',symbol:rule.symbol,reason:'A source matched this rule. Its canonical source does not grant Alerts access. Open Stock Desk to review.',data:{kind:rule.kind,version:rule.version,sourceUnavailable:true}}});
  }
  if(rule.kind==='news' && state.latest?.sourceId && state.latest?.sourceHash) {
    const [parent]=store.parentRecordPolicies([objectId!],{completeSourceBudget:128});
    if(!parent?.live||!parent.sources.some(source=>source.sourceId===state.latest!.sourceId&&source.version===state.latest!.sourceHash))return null;
  }
  const provider = rule.kind === 'quote' ? state.fired?.source : rule.kind === 'filing' ? 'SEC EDGAR' : rule.kind === 'news' ? state.latest?.detail : 'Stock Desk market data';
  const observedAt = rule.kind === 'quote' ? state.fired?.at : state.latest?.at;
  if (!provider || !observedAt || !Number.isFinite(Date.parse(observedAt))) return null;
  return engine.raiseDesk(rule.id, rule.symbol || 'Stock screen', preference, { title: firing.title, ref: {
    desk:'stock', firingId:firing.id, observedAt, provider, reason:firing.reason, symbol:firing.symbol,
    ...(objectId && deskParentAllowed(store,objectId) ? {objectId} : {}), ...(state.latest?.sourceId?{sourceId:state.latest.sourceId}:{}), ...(state.latest?.sourceHash?{sourceHash:state.latest.sourceHash}:{}), ...(state.latest?.canonicalRevisionId?{sourceRevision:state.latest.canonicalRevisionId}:{}), data:{ kind:rule.kind, version:rule.version, params:rule.params,
      ...(state.fired ? {observation:state.fired} : {}), ...(state.latest ? {match:state.latest} : {}), ...(state.reading?{reading:state.reading}:{}),
      ...(rule.kind==='screen'?{matched:state.matched,limited:state.limited}:{}),
    },
  } });
}

/** A score is used only when ESPN actually supplies it. For a team rule the selected team is the subject. */
export function sportsMatchReason(rule: SportsAlertRule, match: SportsMatch): string | null {
  if (match.observation?.endpoint !== rule.endpoint || !match.observation?.checkedAt ||
      !['ok','partial'].includes(match.observation.state) || (rule.eventId && rule.eventId !== match.id) ||
      (rule.teamId && (match.race || ![match.home.id,match.away.id].includes(rule.teamId)))) return null;
  const final = /^(final|full time|ft|ended|post)$/i.test(match.status), live = /^(live|in progress|in)$/i.test(match.status);
  const score = !match.race && /^\d+$/.test(match.home.score) && /^\d+$/.test(match.away.score);
  const result = score ? `${match.away.name} ${match.away.score}, ${match.home.name} ${match.home.score}` : match.name;
  if (rule.condition === 'final' && final) return `ESPN reports final: ${result}.`;
  if (rule.condition === 'live' && live) return `ESPN reports in progress: ${result}.`;
  if (rule.condition !== 'score' || !score || (!live && !final)) return null;
  const selected = rule.teamId ? [match.home,match.away].find(team=>team.id===rule.teamId) : undefined;
  const value = selected ? Number(selected.score) : Number(match.home.score)+Number(match.away.score);
  return value >= rule.threshold! ? `${selected?.name || 'Combined'} score ${value} reached ${rule.threshold}: ${result}.` : null;
}

/** One opt-in scoreboard at a time, using the desk's rate-limited, shared cache. Checks are skipped when no rule is on.
 * Canonical retention is done only for a match that fires. Per-rule fingerprints are persisted with the existing Alert settings. */
export function startSportsDeskAlerts(engine: AlertEngine, memory: () => IntelRuntimeStore,
  read = readSportsScoreboard, now = Date.now) {
  let running = false, stopped = false;
  const checked = new Map<string,number>();
  async function tick() {
    if (running || stopped) return;
    const active = engine.sportsRules().filter(rule=>rule.enabled && (!rule.eventId || !rule.seen.some(item=>item===`${rule.version}:${rule.endpoint}:${rule.eventId}:${rule.condition}`||item===`closed:${rule.version}:${rule.eventId}`)));
    const groups = new Map<string,SportsAlertRule[]>();
    for(const rule of active) { const key=`${rule.endpoint}:${rule.day||'current'}`;groups.set(key,[...(groups.get(key)||[]),rule]); }
    for(const key of checked.keys())if(!groups.has(key))checked.delete(key);
    const due = [...groups.entries()].sort(([a],[b])=>(checked.get(a)||0)-(checked.get(b)||0)).find(([key])=>now()-(checked.get(key)||0)>=60_000);
    if (!due) return;
    running=true;const [key,rules]=due,at=new Date(now()).toISOString();checked.set(key,now());
    try {
      const league=resolveSportsLeague(rules[0].endpoint); if(!league || league.id==='HOME')throw Error('League unavailable.');
      const result=await read(league,rules[0].day);
      if(stopped)return;
      for(const rule of rules) {
        const current=engine.sportsRules().find(item=>item.id===rule.id&&item.version===rule.version&&item.enabled);
        if(!current)continue;
        const seen:string[]=[];let problem:string|undefined;
        const checkedAt = now();
        const fresh = (value?: string) => {
          const time = Date.parse(value || '');
          return time >= Date.parse(rule.updatedAt) && time <= checkedAt && checkedAt - time <= 5 * 60_000;
        };
        // A cached or truncated first read cannot distinguish earlier results from new ones.
        if (!rule.eventId && !rule.baselined) {
          const complete = result.matches.length <= 150 && result.checks.length > 0 &&
            result.checks.every(check => (check.state === 'ok' || check.state === 'empty') && fresh(check.checkedAt)) &&
            result.matches.every(match => fresh(match.observation?.checkedAt));
          if (!complete) {
            engine.sportsChecked(rule.id,rule.version,at,[],'Waiting for a fresh, complete scoreboard before sending alerts.');
            continue;
          }
        }
        for(const match of result.matches.slice(0,150)) {
          const reason=sportsMatchReason(rule,match),observedAt=match.observation?.checkedAt;
          if(!observedAt||!fresh(observedAt))continue;
          if(!reason){if(rule.eventId===match.id&&/^(final|full time|ft|ended|post)$/i.test(match.status)){seen.push(`closed:${rule.version}:${match.id}`);problem='The game finished without matching this condition.';}continue;}
          // A league-wide rule first establishes a baseline, and cannot reannounce historic finals when first created.
          const firingId=`${rule.version}:${rule.endpoint}:${match.id}:${rule.condition}`;
          if(rule.seen.includes(firingId))continue;
          if(!rule.eventId&&!rule.baselined){seen.push(firingId);continue;}
          try {
            const store=memory(), receipt=retainSportsMatches(store,[match],()=>league).get(sportsKeys.match(league,match.id))?.event;
            if(!receipt || !deskParentAllowed(store,receipt.objectId))throw Error('The event does not grant Alerts access in Unified Memory.');
            engine.raiseDesk(rule.id,rule.name,rule,{title:`${match.name}: ${rule.condition==='score'?'Score level reached':rule.condition==='final'?'Final result':'Game in progress'}`,ref:{
              desk:'sports',firingId,endpoint:rule.endpoint,eventId:match.id,observedAt,provider:'ESPN',reason,objectId:receipt.objectId,
              sourceId:receipt.sourceId,sourceRevision:receipt.contentRevision,data:{condition:rule.condition,threshold:rule.threshold,teamId:rule.teamId,status:match.status,
                ...(!match.race?{home:{id:match.home.id,name:match.home.name,score:match.home.score},away:{id:match.away.id,name:match.away.name,score:match.away.score}}:{})},
            }});seen.push(firingId);
          } catch(error){problem=error instanceof Error?error.message:'The event could not be retained.';}
        }
        if(result.checks.some(check=>check.state==='unavailable'))problem='The scoreboard is unavailable.';
        engine.sportsChecked(rule.id,rule.version,at,seen,problem,!result.checks.some(check=>check.state==='unavailable'));
      }
    } catch { for(const rule of rules)engine.sportsChecked(rule.id,rule.version,at,[],'The scoreboard could not be read.'); }
    finally {running=false;}
  }
  const timer=setInterval(()=>void namedBackgroundWork('sports-alerts',tick),60_000);timer.unref?.();
  return {tick,stop(){stopped=true;clearInterval(timer);}};
}
