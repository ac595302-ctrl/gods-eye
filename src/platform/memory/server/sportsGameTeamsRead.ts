import {createHash} from 'node:crypto';
import {worldMemoryPolicyRevision,canonicalWorldMemoryRelationKey} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import {sportsGameTeamsRequestSchema,sportsGameTeamsResponseSchema,type SportsGameTeamsRequest} from '../../../shared/sportsGameTeams';
import type {WorldMemoryPolicyEnvelope} from '../../../types/worldMemory';
import type {IntelRuntimeStore} from './intelRuntimeStore';
import type {WorldMemoryReadService} from './worldMemoryReadService';
import {canonicalObjectId} from './identity/canonicalObjectId';
import {sectionUnavailable,sportsDigest,type SportsProof} from './sources/sportsSections';
import {verifySportsGraphSelection} from './sportsGraphRead';

function requireGame(ok:unknown):asserts ok {if(!ok)throw sectionUnavailable();}
const record=(x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
const standalone=(m:Record<string,unknown>)=>!m.parentRecords&&!m.parentRecordPins&&!m.parentSourceIds&&
  !m.privateTurn&&!m.mapParent&&!m.originalId&&!m.originalIds&&!m.packetId;

function checkGrant(store:IntelRuntimeStore,key:string,pin:SportsProof){
  const source=store.getWorldMemorySourceById(pin.sourceId);
  requireGame(source?.id===pin.sourceId&&source.sourceApp==='global-feed'&&source.scopeKey==='sports-desk'&&
    source.sourceKind==='feed_item'&&source.originClass==='raw_observation'&&source.contentHash===pin.contentRevision&&
    !source.projectId&&!source.datasetId&&!source.deletedAt&&source.sensitivity==='public'&&source.quarantineStatus==='clear');
  const m=source.metadata,policy=m.policyEnvelope as WorldMemoryPolicyEnvelope;
  requireGame(standalone(m)&&m.basis==='sports_provider_listing'&&m.scope===key.split(':')[2]&&m.slot===pin.slot&&
    Array.isArray(m.keys)&&m.keys.length===1&&m.keys[0]===key&&m.publishedAt===pin.checkedAt&&
    policy?.approvedBy==='server_policy_v1'&&policy.version===1&&policy.sensitivity==='public'&&
    policy.retention==='indefinite'&&policy.expiresAt==null&&policy.allowedApplications.includes('global-feed')&&
    policy.allowedApplications.includes('neural-map')&&['allowed','restricted','prohibited'].includes(policy.exportPolicy)&&
    worldMemoryPolicyRevision({sourceApp:source.sourceApp,scopeKey:source.scopeKey,sensitivity:source.sensitivity,
      policy,createdAt:policy.approvedAt})===pin.policyRevision);
}

/** No body reads here. Only the two listing contributions from this game can authorize links. */
function witnesses(store:IntelRuntimeStore,game:SportsGameTeamsRequest['game']){
  return store.withWorldMemoryReadSnapshot(()=>{
    const {heads,kind,rootReviewStatus}=verifySportsGraphSelection(store,game);
    const root=store.getWorldMemoryObjectIdentity(game.objectId),[, ,endpoint,gameId]=game.key.split(':');
    requireGame(kind==='match'&&root?.kind==='event'&&root.subtype==='sports_match'&&standalone(root.metadata)&&
      root.identifiers.espnEvent===endpoint+':'+gameId);
    for(const {head} of heads)checkGrant(store,game.key,head.proof);
    const listing=heads.find(h=>h.expected.slot==='listing')!.head;
    const event=heads.find(h=>h.expected.slot==='event')!.head.section.fields;
    const sides=record(listing.section.fields.sides);
    requireGame(!event.race&&listing.participants.length===2&&sides.home!==sides.away);
    const teams=(['home','away'] as const).map(side=>{
      const id=sides[side],party=record(event[side]);
      requireGame(typeof id==='string'&&/^[A-Za-z0-9._-]{1,64}$/.test(id)&&record(event.sides)[side]===id&&
        party.id===id&&typeof party.name==='string');
      const key='sports-team:espn:'+endpoint+':'+id,objectId=canonicalObjectId(key);
      const team=store.getWorldMemoryObjectIdentity(objectId),current=store.sportsSection(key,'listing');
      requireGame(current&&current.proof.objectId===objectId&&team?.id===objectId&&team.canonicalKey===key&&
        team.kind==='entity'&&team.subtype==='organization'&&team.metadata.organizationKind==='sports_team'&&
        team.identifiers.espnTeam===endpoint+':'+id&&team.revision===current.proof.revision&&
        team.sensitivity==='public'&&team.quarantineStatus==='clear'&&!team.deletedAt&&!team.projectId&&!team.datasetId&&
        standalone(team.metadata)&&['verified','unreviewed'].includes(team.reviewStatus));
      const ref=record(record(team.metadata.sportsSections).listing);
      requireGame(current.section.links===1&&ref.sourceId===current.proof.sourceId&&ref.hash===current.proof.hash&&
        current.section.name===party.name.replace(/\s+/g,' ').trim()&&current.section.name!=='TBD');
      checkGrant(store,key,current.proof);
      const link=listing.participants.find(row=>row.side===side);
      const pair={sourceObjectId:objectId,targetObjectId:game.objectId,relationType:'participates_in'};
      const expected='wmrel_'+createHash('sha256').update(canonicalWorldMemoryRelationKey(pair)).digest('hex').slice(0,24);
      requireGame(link?.id===expected&&link.src===objectId&&link.dst===game.objectId);
      return {side,key,name:current.section.name,listing:current.proof,reviewStatus:team.reviewStatus,
        relation:{id:link.id,revision:link.revision,sourceId:listing.proof.sourceId,sourceObjectId:objectId,
          targetObjectId:game.objectId,type:'participates_in',direction:'directed',status:link.status}};
    });
    return {teams,rootReviewStatus,name:listing.section.name};
  });
}

export async function readSportsGameTeams(store:IntelRuntimeStore,reads:Pick<WorldMemoryReadService,'sportsGraphSelection'>,
  input:unknown,signal:AbortSignal){
  const {game,expectedDigest}=sportsGameTeamsRequestSchema.parse(input);
  signal.throwIfAborted();
  const before=witnesses(store,game),value=await reads.sportsGraphSelection(game,signal);
  signal.throwIfAborted();
  const current=witnesses(store,game),root=game.sections.find(p=>p.slot==='listing')!;
  const {expiresAt,...display}=value;
  requireGame(sportsDigest(before)===sportsDigest(current)&&expiresAt>Date.now()&&expiresAt<=Date.now()+60_000&&
    display.kind==='match'&&display.objectId===game.objectId&&display.revision===game.revision&&
    display.name===current.name&&display.rootReviewStatus===current.rootReviewStatus&&
    display.rootSourceId===root.sourceId&&display.rootCheckedAt===root.checkedAt&&display.panels.length===game.sections.length-1&&
    display.panels.every(p=>game.sections.some(s=>s.slot===p.slot&&s.checkedAt===p.checkedAt&&s.sourceId===p.sourceId)));
  const digest=sportsDigest(['sports-game-teams-v2',game,display,current.teams]);
  requireGame(!expectedDigest||expectedDigest===digest);
  return sportsGameTeamsResponseSchema.parse({game:{...display,expiresAt,exportPolicy:'prohibited'},teams:current.teams,digest});
}
