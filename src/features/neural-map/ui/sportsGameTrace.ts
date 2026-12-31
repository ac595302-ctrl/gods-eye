import type {DeskTraceLaunch} from '../../../shared/deskTraceLaunch';
import {sportsGameTeamsResponseSchema} from '../../../shared/sportsGameTeams';
import type {WorldMemoryEdge,WorldMemoryNode} from '../../../types/worldMemory';
import {scopedTraceResponse,type ScopedTraceResponse} from './scopedDeskTraceProjection';

/** Expanding a game discloses just the two verified listings and their
 * participation assertions. Never follow descendants of a team. */
export function sportsGameTrace(launch:DeskTraceLaunch,raw:unknown,expectedDigest?:string,now=Date.now()):ScopedTraceResponse{
  const parsed=sportsGameTeamsResponseSchema.safeParse(raw);
  if(launch.kind!=='sports'||!parsed.success)return {state:'unavailable'};
  const {teams,game,digest}=parsed.data;
  if(expectedDigest&&digest!==expectedDigest)return {state:'stale'};
  const response=scopedTraceResponse(launch,game,now);
  const endpoint=launch.request.key.split(':')[2];
  if(response.state!=='ready'||!response.graph.teamsAvailable||
    teams.some(t=>t.key.split(':')[2]!==endpoint))return {state:'unavailable'};
  const root=response.graph;
  const nodes:WorldMemoryNode[]=teams.map(t=>({
    id:t.listing.objectId,nodeKey:'object:'+t.listing.objectId,sourceId:t.listing.sourceId,label:t.name,
    kind:'entity',weight:.5,metadata:{
      canonicalObjectId:t.listing.objectId,graphRevision:t.listing.revision,objectType:'organization',recordType:'entity',
      reviewStatus:t.reviewStatus,deskTraceRestricted:true,sourceCount:1,side:t.side,checkedAt:t.listing.checkedAt,
    },
  }));
  const edges:WorldMemoryEdge[]=teams.map(({relation:r,side})=>({
    id:r.id,sourceId:r.sourceId,sourceNodeKey:'object:'+r.sourceObjectId,targetNodeKey:'object:'+r.targetObjectId,
    relation:r.type,weight:.5,metadata:{canonicalRelationId:r.id,relationRevision:r.revision,direction:r.direction,
      label:side==='home'?'Home team':'Away team',status:r.status,validationStatus:'valid',epistemicStatus:'asserted',
      basis:'sports_listing_v2',deskTraceRestricted:true},
  }));
  const sourceRefs=[...root.provenance.sourceRefs!,...teams.map(team=>team.listing.sourceId)];
  return {state:'ready',graph:{...root,nodes:[...root.nodes,...nodes],edges,teamDigest:digest,provenance:{
    ...root.provenance,scope:'Game and teams',sourceRefs,sourceCount:sourceRefs.length,recordCount:3,relationshipCount:2,
  }}};
}
