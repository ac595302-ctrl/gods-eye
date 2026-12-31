import assert from 'node:assert/strict';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {sceneViewPreview} from '../src/shared/researchView';
import {sportsGameProjection} from '../src/features/global-feed/server/sports/researchEvidence';
import type {ResearchEngine,ResearchEvent} from '../src/shared/externalResearch';

const game={id:'123',name:'Synthetic North v South',status:'LIVE',statusDetail:'67 minutes',venue:'Fixture stadium',startTime:'2026-10-21T19:00:00Z',clock:'67:00',home:{id:'1',name:'North',score:'2',badge:'https://a.espncdn.com/i/teamlogos/soccer/500/1.png'},away:{id:'2',name:'South',score:'1',badge:'https://a.espncdn.com/i/teamlogos/soccer/500/2.png'}};
const unscored=sportsGameProjection({...game,home:{...game.home,score:''}});
const untrusted=sportsGameProjection({...game,home:{...game.home,badge:'http://127.0.0.1/private'}});
assert.ok('home' in unscored&&'home' in untrusted);
assert.equal(unscored.home.score,'','missing provider score stays missing');
assert.equal(untrusted.home.badge,undefined);
const feed=new FeedResearchSourceIndex(':memory:');let failure:unknown,reads=0;
const engine:ResearchEngine={id:'codex',status:async()=>({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}),login:async()=>({status:'unsupported'}),dispose:async()=>{},run:async input=>{
 try{
  assert.ok(input.tools.some(tool=>tool.name==='sports_read'));assert.ok(input.tools.some(tool=>tool.name==='market_history'),'public finance is also available without making Intel a Stock Desk');
  assert.ok(!input.tools.some(tool=>tool.name==='map_context'||tool.name==='neural_search'));
  assert.match(input.developerInstructions||'',/INTEL SEARCH ADAPTIVE ANSWER/);
  const raceResult=await input.callTool('sports_read',{kind:'scoreboard',league:'F1'}) as any;
  assert.equal(raceResult.evidence.data.games[0].race.session,'Qualifying');
  const result=await input.callTool('sports_read',{kind:'match',league:'UCL',id:'123'}) as any;
  assert.equal(result.evidence.data.games[0].home.score,'2');assert.ok(result.media.home);assert.ok(result.media.away);
  return `The fixture provider reports North 2–1 South at 67 minutes [${result.citationId}].`;
 }catch(error){failure=error;throw error;}
}};
const service=new ResearchService({engines:[engine],feedSources:feed,sportsRead:async(request)=>{reads++;
 if(request.league==='F1')return {kind:'scoreboard',league:'F1',title:'Synthetic session',source:'Synthetic sports provider',
    url:'https://example.test/race',capturedAt:1792609100000,
    data:{scope:'current',games:[{id:'17',name:'Synthetic GP',status:'LIVE',race:{name:'Synthetic GP',session:'Qualifying',
      sessions:[{name:'Qualifying',time:'2026-10-21T19:00:00Z',status:'In progress'}],order:[{name:'Nora Vale',position:2,team:'Test Motorsport'}]}}]},
    note:'Synthetic session'};
 return{kind:'match',league:'UCL',title:'Synthetic match snapshot',source:'Synthetic sports provider',url:'https://example.test/123',capturedAt:1792609200000,data:{id:'123',games:[game],roster:[],events:[{id:'goal',label:'Goal',text:'North scores.',teamName:'North',clock:'56',period:'2',score:'2–1'}],truncated:false},note:'Synthetic fixture; not current match data.'};},scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private providers');}});
try{
 const events:ResearchEvent[]=[];
 await service.runFeed({surface:'intel',engine:'codex',model:'fixture',question:'What is the score?',selectedIds:[],requestKey:crypto.randomUUID()},event=>events.push(event),new AbortController().signal);
 assert.ifError(failure);assert.equal(reads,2);assert.ok(events.some(event=>event.type==='completed'&&event.state==='completed'));
 const view=events.filter(event=>event.type==='view').at(-1);assert.ok(view?.type==='view');assert.equal(view.view.surface,'intel');
 const preview=sceneViewPreview(view.view)!;
 const race=JSON.parse(preview.nodes.find(node=>node.kind==='sports_race')!.detail);
 assert.equal(race.session,'Qualifying');
 assert.ok(!race.home&&!race.away);
 assert.equal(JSON.parse(preview.nodes.find(node=>node.kind==='sports_session')!.detail).raceId,'17');
 const entrant=preview.nodes.find(node=>node.kind==='sports_entry')!;
 assert.equal(entrant.label,'Nora Vale');
 assert.equal(JSON.parse(entrant.detail).position,2);
 const match=JSON.parse(preview.nodes.find(node=>node.kind==='sports_match')!.detail);
 assert.deepEqual([match.home.score,match.away.score,match.clock],['2','1','67:00']);
 assert.equal(match.startTime,game.startTime);assert.equal(match.capturedAt,1792609200000);
 assert.ok(events.some(event=>event.type==='citation'&&event.citation.id===match.home.mediaCitationId&&event.citation.image===game.home.badge));
 assert.equal(JSON.parse(preview.nodes.find(node=>node.kind==='sports_event')!.detail).clock,'56');
 assert.equal(preview.nodes.some(node=>node.kind==='roster_player'),false,'a match with no roster remains a useful match snapshot');
}finally{feed.close();await service.dispose();}
console.log('Intel receives exact sourced scores/status/time/events and bound emblem references; structured display JSON survives projection without inventing roster data.');
