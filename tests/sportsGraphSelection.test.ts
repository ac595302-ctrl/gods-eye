import assert from 'node:assert/strict';
import {resolveUniversalHandoff} from '../src/platform/memory/server/universalHandoff';
import {resolveGraphHandoff} from '../src/platform/memory/server/graphHandoff';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {retainSportsMatchSummary} from '../src/features/global-feed/server/sports/sportsSummaryMemory';
import {retainSportsTeam} from '../src/features/global-feed/server/sports/sportsMemory';
import type {SportsMatch,SportsTeamDetail} from '../src/features/global-feed/server/sports/service';
import {resolveSportsGraphSelection,verifySportsGraphSelection} from '../src/platform/memory/server/sportsGraphRead';
import {memoryReadsFor} from '../src/platform/memory/server/sharedMemoryReads';
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'sports-graph-selection-'));
const store=new IntelRuntimeStore(path.join(folder,'memory.sqlite'));
const league={id:'NFL' as const,label:'NFL',endpoint:'football/nfl'};
const at=(n:number)=>new Date(Date.UTC(2026,0,1,0,n)).toISOString();
const match:SportsMatch={id:'5',name:'Visitor at Host',venue:'Fixture park',status:'LIVE',statusDetail:'Live',league:'NFL',
  home:{id:'1',name:'Host',score:'7'},away:{id:'2',name:'Visitor',score:'3'},
  observation:{endpoint:league.endpoint,league:'NFL',resource:'summary',scope:'5',provider:'ESPN',state:'ok',count:1,
    checkedAt:at(1),requestedAt:at(1)}};
const body={match,observation:match.observation,
  stats:[{team:{id:'1'},statistics:[{label:'First downs',displayValue:'4'}]}],
  scoringEvents:[{id:'play-1',label:'Touchdown',text:'Host scores',period:'1',clock:'01:20',score:'7-3'}],
  probability:.9,news:[{description:'NEVER PROJECT'}]};
const pin=(key:string,receipt:ReturnType<typeof retainSportsMatchSummary>)=>({
  version:2,kind:'sports-section',origin:'global-feed',destination:'neural-map',key,...receipt,
});
try{
  const stray=retainSportsMatchSummary(store,league,match,{...body,match:{...match,id:'42'}});
  assert.ok(!stray.sections.some(s=>s.slot==='summary'));
  const kept=retainSportsMatchSummary(store,league,match,body);
  const request=pin('sports-match:espn:football/nfl:5',kept);
  assert.equal(kept.sections.length,3);
  const {inspectSportsReceipt}=await import('../src/features/global-feed/server/sports/sportsReceipt');
  const {sportsReceiptRequestSchema,checkReceiptView}=await import('../src/shared/sportsReview');
  const verifyUI=async(saved:unknown)=>{
    const opened=sportsReceiptRequestSchema.parse(JSON.parse(JSON.stringify(saved)));
    return checkReceiptView(opened,JSON.parse(JSON.stringify(inspectSportsReceipt(store,opened))));
  };
  assert.match(JSON.stringify(await verifyUI({state:'saved',...kept})),/First downs/);
  const direct=resolveSportsGraphSelection(store,request);
  assert.equal(direct.kind,'match');
  assert.equal(direct.objectId,kept.objectId);
  assert.equal(direct.panels.length,2);
  assert.match(JSON.stringify(direct),/Host scores/);
  assert.match(JSON.stringify(direct),/First downs/);
  assert.doesNotMatch(JSON.stringify(direct),/NEVER PROJECT|probability|leagueId/);
  const repeated=retainSportsMatchSummary(store,league,match,body);
  assert.deepEqual(repeated,kept);
  const reads=memoryReadsFor(store);
  const worker=await reads.sportsGraphSelection(request);
  assert.ok(worker.expiresAt>Date.now());
  const {scopedTraceResponse}=await import('../src/features/neural-map/ui/scopedDeskTraceProjection');
  const {sportsGraphSelectionSchema}=await import('../src/shared/sportsGraphSelection');
  assert.equal(scopedTraceResponse({kind:'sports',request:sportsGraphSelectionSchema.parse(request)},worker).state,'ready');
  assert.deepEqual({...worker,expiresAt:0},{...direct,expiresAt:0});
  const {readSportsGameTeams}=await import('../src/platform/memory/server/sportsGameTeamsRead');
  const teamResponse=await readSportsGameTeams(store,reads,{version:2,kind:'sports-game-teams',game:request},new AbortController().signal);
  assert.deepEqual(teamResponse.teams.map(t=>t.side),['home','away']);
  assert.match(JSON.stringify(teamResponse.game.panels),/First downs/);
  // The exact panel owner can approve a single named document without
  // conferring a generic app grant. Race the worker with a changed root.
  const vault={seal:()=>Buffer.alloc(44),open:()=>{throw Error('preview only');}};
  const preview={action:'desk-preview',selection:{profile:'sports-panels-v1',receipt:request},kind:'report'};
  const inspect=store.documentAuthority(reads,vault);
  const checked=await inspect(preview,new AbortController().signal);
  assert.ok('view' in checked&&checked.view.profile==='sports-panels-v1');
  assert.deepEqual(checked.view.panels,worker.panels);
  assert.doesNotMatch(JSON.stringify(checked),/NEVER PROJECT|probability|leagueId/);
  await assert.rejects(inspect({...preview,selection:{...preview.selection,receipt:{...request,revision:request.revision+1}}},new AbortController().signal));
  const race=store.documentAuthority({deskOwnerWitness:async()=>{throw Error('no owner expected');},sportsGraphSelection:async()=>({...worker,revision:worker.revision+1})},vault);
  await assert.rejects(race(preview,new AbortController().signal));
  // A checked Desk view is a local display. Reopening the same ID in Files
  // must not turn that display into a Report/Intel/Sheet grant.
  const assertDeskAudience=(objectId:string,expectedRevision:number)=>{
    const records=[{objectId,expectedRevision}];
    for(const [destination,consumer] of [['report-studio','report'],['report-studio','sheet'],['intel-search','intel-search']]){
      const selection=resolveGraphHandoff(store,{version:2,stage:'prepare',purpose:'display',scope:'investigative',
        origin:'neural-map',destination,consumer,records,relations:[]});
      assert.ok(!selection.ok && selection.status===403,'No generic graph grant for '+consumer);
    }
    for(const destination of ['report-studio','intel-search','world-map']){
      const result=resolveUniversalHandoff(store,{version:1,origin:'files',
        intent:destination==='world-map'?'open':'send',destination,records});
      assert.ok(result.ok===false && result.status===403,'Files must preserve the Desk audience for '+destination);
      assert.doesNotMatch(JSON.stringify(result),/Visitor at Host|Fixture park|First downs|Host scores|QXY|Provider example|A retained headline/);
    }
  };

  assertDeskAudience(direct.objectId,direct.revision);
  // Exercise the object-parent and exact source-parent paths independently.
  {
    const outer=store.ingestWorldMemoryEnvelopeV2({
      schemaVersion:2,idempotencyKey:'desk-parent-fixture',producerId:'legacy-client-bridge',originClass:'app_snapshot',
      requestedProjectionPolicy:'observations_only',
      packet:{id:'desk-parent-fixture',title:'Fixture',sourceApp:'world-map',sourceKind:'app_data',sensitivity:'public',
        text:'Visible child',policy:{allowedApplications:['world-map','files','report-studio'],retention:'indefinite',
          exportPolicy:'allowed',modelProcessing:'allowed'}}
    },{clientSubmission:false}).result!.source.id;
    const raw=kept.sections.find(row=>row.slot==='event')!;
    const parents=[{objectId:direct.objectId,revision:direct.revision},
      {sources:[{sourceId:raw.sourceId,version:raw.contentRevision}]}];
    for(const [i,parent] of parents.entries()){
      const child=store.upsertWorldMemoryObject({canonicalKey:'desk:derived:'+i,kind:'claim',displayLabel:'Visible child',
        description:'Derived fixture',sensitivity:'public',metadata:{parentRecords:[parent]}},{sourceId:outer});
      const result=resolveUniversalHandoff(store,{version:1,origin:'files',intent:'send',destination:'report-studio',
        records:[{objectId:child.id,expectedRevision:child.revision}]});
      assert.ok(result.ok===false && result.status===403,'A derived record must keep the Desk audience of parent '+i);
    }
  }

  const controller=new AbortController();controller.abort();
  await assert.rejects(reads.sportsGraphSelection(request,controller.signal));
  assert.throws(()=>resolveSportsGraphSelection(store,{...request,key:'sports-match:espn:football/nfl:7'}));
  assert.throws(()=>resolveSportsGraphSelection(store,{...request,sections:[...request.sections,request.sections[0]]}));
  assert.throws(()=>resolveSportsGraphSelection(store,{...request,sections:request.sections.map((s,i)=>i===0?{...s,generation:s.generation+1}:s)}));
  assert.throws(()=>resolveSportsGraphSelection(store,{...request,destination:'world-map'}));
  const summary=kept.sections.find(s=>s.slot==='summary')!;
  {
    // Corrections to a different game cannot affect the existing fixture.
    const event:SportsMatch={...match,id:'712',observation:{...match.observation!,scope:'712'}};
    const save=(current:SportsMatch)=>retainSportsMatchSummary(store,league,current,
      {...body,match:current,observation:current.observation});
    const first=save(event);
    const correction:SportsMatch={...event,home:{...event.home,score:'10'},
      observation:{...event.observation!,checkedAt:at(2),requestedAt:at(2)}};
    const second=save(correction);
    const prior=first.sections.find(s=>s.slot==='summary')!;
    const fresh=second.sections.find(s=>s.slot==='summary');
    assert.ok(prior);
    assert.notEqual(second.sections.find(s=>s.slot==='event')?.hash,first.sections.find(s=>s.slot==='event')?.hash);
    assert.notEqual(fresh?.sourceId,prior.sourceId,'identical rows may not silently acquire a new event owner');
    const mixed={...second,sections:[...second.sections.filter(s=>s.slot!=='summary'),{...prior,revision:second.revision}]};
    const request=pin('sports-match:espn:football/nfl:712',mixed);
    assert.throws(()=>verifySportsGraphSelection(store,request));
    assert.throws(()=>resolveSportsGraphSelection(store,request));
    assert.throws(()=>inspectSportsReceipt(store,{state:'saved',...mixed}));
  }
  store.deleteWorldMemorySource(summary.sourceId);
  assert.throws(()=>verifySportsGraphSelection(store,request));
  store.restoreWorldMemorySource(summary.sourceId);
  assert.throws(()=>resolveSportsGraphSelection(store,request));
  // A fallback with a valid selected scoreboard receipt can never manufacture
  // a scoring list or borrow a different match's summary.
  const fallback:SportsMatch={...match,id:'6',observation:{...match.observation!,scope:'current',resource:'scoreboard',checkedAt:at(2),requestedAt:at(2)}};
  const fallbackReceipt=retainSportsMatchSummary(store,league,fallback,{...body,match:fallback,observation:fallback.observation,fallback:true});
  assert.equal(fallbackReceipt.sections.length,2);
  const fallbackDisplay=resolveSportsGraphSelection(store,pin('sports-match:espn:football/nfl:6',fallbackReceipt));
  assert.equal(fallbackDisplay.panels.length,1);
  assert.doesNotMatch(JSON.stringify(fallbackDisplay),/Host scores/);
  const detail:SportsTeamDetail={team:{id:'11',name:'Synthetic team',abbreviation:'ST',shortName:'Synthetic',logo:''},
    roster:[],stats:[],leaders:[],schedule:[{id:'8',date:at(2),name:'Selected season fixture',opponent:'Opponent',status:'FINAL',result:'W',score:'3-1'}],
    requestedSeason:2025,seasonYear:2025,scheduleOmitted:3,checkedAt:{schedule:at(3)},diagnostics:{generatedAt:at(3),errors:[]}};
  const team=retainSportsTeam(store,league,detail);
  const chosen=team.sections.filter(s=>s.slot==='listing'||s.slot==='schedule-2025');
  const teamRequest=pin('sports-team:espn:football/nfl:11',{...team,sections:chosen});
  const teamDisplay=resolveSportsGraphSelection(store,teamRequest);
  assert.match(JSON.stringify(await verifyUI({state:'saved',...team})),/Selected season fixture/);
  assert.equal(teamDisplay.panels[0].slot,'schedule-2025');
  assert.equal(teamDisplay.panels[0].omitted,3);
  assert.match(JSON.stringify(teamDisplay),/Selected season fixture/);
  assert.throws(()=>resolveSportsGraphSelection(store,{...teamRequest,sections:chosen.map(s=>s.slot==='schedule-2025'?{...s,slot:'schedule-2024'}:s)}));
  // Replacing the visible selected root after the worker returned must also
  // defeat the final writer delivery check.
  retainSportsTeam(store,league,{...detail,schedule:[{...detail.schedule[0],score:'3-2'}],checkedAt:{schedule:at(4)}});
  assert.throws(()=>verifySportsGraphSelection(store,teamRequest));
}finally{
  store.close();
  fs.rmSync(folder,{recursive:true,force:true});
}
