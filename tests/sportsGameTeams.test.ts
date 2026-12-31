import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {retainSportsMatches,sportsKeys} from '../src/features/global-feed/server/sports/sportsMemory';
import type {SportsMatch} from '../src/features/global-feed/server/sports/service';
import {resolveSportsGraphSelection} from '../src/platform/memory/server/sportsGraphRead';
import {readSportsGameTeams} from '../src/platform/memory/server/sportsGameTeamsRead';
import {sportsGameTeamsResponseSchema} from '../src/shared/sportsGameTeams';
import {sportsGraphSelectionSchema} from '../src/shared/sportsGraphSelection';

import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';

async function exercise(){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'sports-participants-'));
  const store=new IntelRuntimeStore(path.join(folder,'fixture.sqlite'));
  try{
    const league={id:'NFL' as const,label:'NFL',endpoint:'football/nfl'},checkedAt='2026-01-01T12:00:00.000Z';
    const match:SportsMatch={id:'42',name:'Away at Home',venue:'Park',status:'LIVE',statusDetail:'Live',league:'NFL',
      home:{id:'17',name:'Home Club',score:'0'},away:{id:'44',name:'Away Club',score:'7'},
      observation:{endpoint:league.endpoint,league:'NFL',resource:'summary',scope:'42',provider:'ESPN',state:'ok',
        count:1,checkedAt,requestedAt:checkedAt}};
    const key=sportsKeys.match(league,match.id),kept=retainSportsMatches(store,[match],()=>league).get(key)!;
    const game=sportsGraphSelectionSchema.parse({version:2,kind:'sports-section',origin:'global-feed',destination:'neural-map',
      key,objectId:kept.event.objectId,revision:kept.event.revision,sections:[kept.event,kept.listing]});
    const request={version:2,kind:'sports-game-teams',game};
    const db=(store as any).db;
    let during:(()=>void)|undefined;
    const read=(input:unknown=request)=>readSportsGameTeams(store,{sportsGraphSelection:async query=>{
      const value=resolveSportsGraphSelection(store,query);during?.();return value;
    }},input,new AbortController().signal);
    assert.equal(sportsGraphSelectionSchema.safeParse(request).success,false);
    await assert.rejects(read({...request,teamIds:[kept.home!.objectId]}));
    assert.ok(!('teams' in resolveSportsGraphSelection(store,game)));
    const value=await read();
    assert.equal(value.game.exportPolicy,'prohibited');
    assert.equal(value.game.teamsAvailable,true);
    assert.deepEqual(value.teams.map(t=>[t.side,t.listing.objectId,t.relation.targetObjectId,t.relation.sourceId]),
      [['home',kept.home!.objectId,game.objectId,kept.listing.sourceId],['away',kept.away!.objectId,game.objectId,kept.listing.sourceId]]);
    const [home,away]=value.teams,repeat={...request,expectedDigest:value.digest};
    const {sportsGameTrace}=await import('../src/features/neural-map/ui/sportsGameTrace');
    const {drawDeskSelection}=await import('../src/features/neural-map/ui/deskSelectionLayout');
    const launch={kind:'sports' as const,request:game};
    const arrival=sportsGameTrace(launch,value);
    assert.ok(arrival.state==='ready');
    assert.equal(arrival.graph.nodes.length,3);
    assert.equal(arrival.graph.edges.length,2);
    assert.deepEqual(arrival.graph.edges.map(e=>e.metadata?.label),['Home team','Away team']);
    assert.equal(arrival.graph.provenance.exportPolicy,'prohibited');
    assert.equal(drawDeskSelection(arrival.graph).links.length,2);
    assert.equal(sportsGameTrace(launch,value,'0'.repeat(64)).state,'stale');
    assert.equal(sportsGameTrace(launch,{...value,teams:value.teams.map(t=>({...t,key:t.key.replace('football/nfl','football/ncaa')}))}).state,'unavailable');
    assert.deepEqual([home.listing,away.listing],[kept.home,kept.away]);
    assert.equal(home.relation.sourceObjectId,home.listing.objectId);
    assert.equal(away.relation.sourceObjectId,away.listing.objectId);
    assert.equal(home.relation.direction,'directed');
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[{...home,reviewStatus:'merged'},away]}).success);
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[{...home,relation:{...home.relation,
      targetObjectId:away.listing.objectId}},away]}).success);
    assert.equal((await read(repeat)).digest,value.digest);
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[away,home]}).success);
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[home]}).success);
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[home,away,home]}).success);
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[home,{...away,relation:home.relation}]}).success);
    assert.ok(!sportsGameTeamsResponseSchema.safeParse({...value,teams:[home,{...away,profile:{}}]}).success);
    await assert.rejects(read({...request,expectedDigest:'0'.repeat(64)}));
    db.prepare("UPDATE intel_world_memory_relations SET description='PRIVATE LABEL' WHERE id=?").run(home.relation.id);
    assert.doesNotMatch(JSON.stringify(await read(repeat)),/PRIVATE LABEL|epistemicStatus|part_of|member_of/);
    const restrict=db.prepare("UPDATE intel_world_memory_objects SET review_status=? WHERE id=?");
    restrict.run('merged',home.listing.objectId);
    await assert.rejects(read());
    restrict.run(home.reviewStatus,home.listing.objectId);
    const policy=db.prepare('UPDATE intel_world_memory_source_lifecycle SET policy_revision=? WHERE source_id=?');
    policy.run('revoked',away.listing.sourceId);
    await assert.rejects(read());
    policy.run(away.listing.policyRevision,away.listing.sourceId);
    const edit=db.prepare('UPDATE intel_world_memory_relation_sources SET provenance_json=json_set(provenance_json,\'$.side\',?) WHERE relation_id=? AND source_id=?');
    edit.run('away',home.relation.id,kept.listing.sourceId);
    await assert.rejects(read());
    edit.run('home',home.relation.id,kept.listing.sourceId);
    assert.equal((await read(repeat)).digest,value.digest);
    const workerChanged=()=>readSportsGameTeams(store,{sportsGraphSelection:async query=>{
      const root=resolveSportsGraphSelection(store,query);
      return {...root,revision:root.revision+1};
    }},request,new AbortController().signal);
    await assert.rejects(workerChanged());
    during=()=>db.prepare('UPDATE intel_world_memory_relations SET revision=revision+1 WHERE id=?').run(home.relation.id);
    await assert.rejects(read());
    during=undefined;
    await assert.rejects(read(repeat));
    assert.notEqual((await read()).digest,value.digest);
    during=()=>store.updateWorldMemorySource(away.listing.sourceId,{sensitivity:'restricted'});
    await assert.rejects(read());
    during=undefined;
    await assert.rejects(read());
    console.log('Sports game participants verified with exact roles, revision pinning and withdrawal checks.');
  }finally{store.close();fs.rmSync(folder,{recursive:true,force:true});}
}
void exercise().catch(error=>{console.error(error);process.exitCode=1;});
