import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {sportsReviewRows,sportsReviewCitation} from '../src/platform/memory/server/sources/sportsReviewProjection';
import {checkReceiptView,sportsResultCounts,sportsReceiptRequestSchema,sportsReviewPanelSchema} from '../src/shared/sportsReview';

const pending=sportsReviewRows('schedule',{schedule:[{name:'Game',status:'Scheduled',date:'2026-01-03'}]},'body');
assert.equal(pending.rows[0].instant,undefined);
assert.match(pending.rows[0].context!,/2026-01-03 · Time not set/);
const game=sportsReviewRows('event',{status:'Final',home:{name:'Home',score:'0',badge:'external'},away:{name:'Away',score:'2'},startTime:'2026-12-01T00:00:00Z',timeSet:false,odds:{secret:'do not expose'}},'body');
assert.deepEqual(game.rows.filter(row=>row.role==='score').map(row=>row.value),['2','0']);
assert.ok(game.rows.some(row=>row.label==='Listed start day'&&row.value==='2026-12-01'));
assert.ok(!JSON.stringify(game).includes('external'));
assert.ok(!JSON.stringify(game).includes('do not expose'));
assert.equal(sportsReviewRows('event',{race:{name:'Race'},home:{name:'Placeholder',score:'0'},away:{name:'Placeholder 2',score:'0'}},'body').rows.filter(row=>row.role==='score').length,0);
const schedule=sportsReviewRows('schedule-2025',{schedule:[
  {name:'Round one',status:'Final',result:'W',score:'2-0'},{name:'Round two',status:'Scheduled'},{name:'Round three',status:'Final',result:'D'}],scheduleOmitted:3},'body');
assert.deepEqual(sportsResultCounts(schedule.rows),{W:1,L:0,D:1,unclassified:1});
assert.equal(schedule.omitted,3);
const summary=sportsReviewRows('summary',{statistics:[{label:'Possession',value:'0%',context:'Home'}],scoring:[{label:'Goal',value:'Provider play',context:'90′'}],omitted:4},'body');
assert.deepEqual(summary.rows.map(row=>row.role),['box','play']);assert.equal(summary.omitted,4);
const citation=sportsReviewCitation('match',{games:[{name:'Race',status:'Final',home:{name:'Placeholder',score:'0'}}],roster:[],providerPolicy:'not displayable'},'F1');
assert.ok(!JSON.stringify(citation).includes('Placeholder'));
assert.ok(!JSON.stringify(citation).includes('providerPolicy'));
const panel={slot:'event',checkedAt:'2026-12-01T00:00:00Z',sourceId:'sports-desk:v2:fixture',rows:game.rows,omitted:0};
assert.ok(sportsReviewPanelSchema.safeParse(panel).success);
assert.ok(!sportsReviewPanelSchema.safeParse({...panel,providerPacket:{}}).success);

const objectId='wmobj_'+'a'.repeat(24),pin={objectId,revision:1,slot:'event',sourceId:panel.sourceId,generation:1,contentRevision:'a',policyRevision:'b',checkedAt:panel.checkedAt,hash:'c'.repeat(64)};
const request=sportsReceiptRequestSchema.parse({state:'saved',objectId,revision:1,sections:[pin]});
const saved={objectId,revision:1,observations:[{name:'Fixture',sourceId:panel.sourceId,section:'event',checkedAt:panel.checkedAt,description:'Saved',panels:[panel]}]};
assert.ok(await checkReceiptView(request,saved,objectId));
assert.equal(await checkReceiptView(request,{...saved,revision:2},objectId),null);
assert.equal(await checkReceiptView(request,{...saved,observations:[{...saved.observations[0],panels:[{...panel,sourceId:'different'}]}]},objectId),null);
assert.equal(await checkReceiptView(request,{...saved,observations:[{...saved.observations[0],facts:{raw:true}}]},objectId),null);
{
  const wanted=sportsReceiptRequestSchema.parse({sportsCitation:'sports:NFL:match:1:current:'+'a'.repeat(64)});
  const other={...saved,objectId:'wmobj_research_'+'e'.repeat(32),observations:[{
    ...saved.observations[0],section:'Provider snapshot',sourceId:'wm_research_'+'e'.repeat(24)+'_'+'f'.repeat(24),
    panels:[{...panel,sourceId:'wm_research_'+'e'.repeat(24)+'_'+'f'.repeat(24)}]}]};
  assert.equal(await checkReceiptView(wanted,other),null,'an unrelated valid research response cannot satisfy the clicked citation');
  assert.ok('sportsCitation' in wanted);
  const withKey={...other,sportsCitation:wanted.sportsCitation};
  assert.equal(await checkReceiptView(wanted,withKey),null,'echoing the expected citation cannot substitute another record');
  const digest=createHash('sha256').update(JSON.stringify(['sports-ask-v2',wanted.sportsCitation])).digest('hex');
  const sourceId='wm_research_'+digest.slice(0,24)+'_'+'f'.repeat(24);
  const exact={...withKey,objectId:'wmobj_research_'+digest.slice(0,32),observations:[{
    ...other.observations[0],sourceId,panels:[{...panel,sourceId}]}]};
  assert.ok(await checkReceiptView(wanted,exact));
  assert.equal(await checkReceiptView(wanted,{...exact,objectId:exact.objectId.slice(0,-8)+'11002233'}),null);
}
console.log('Sports review presentation checks passed');
