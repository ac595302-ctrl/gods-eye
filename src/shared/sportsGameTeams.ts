import {z} from 'zod';
import {sportsGraphSelectionSchema} from './sportsGraphSelection';
import {sportsReviewPanelSchema} from './sportsReview';

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const game=sportsGraphSelectionSchema.refine(req=>req.key.startsWith('sports-match:espn:'));
/** A display-only expansion of one selected game. Never a launch, document or generic graph proof. */
export const sportsGameTeamsRequestSchema=z.object({
  version:z.literal(2),kind:z.literal('sports-game-teams'),game,expectedDigest:digest.optional(),
}).strict();
const selection=sportsGraphSelectionSchema.shape;
const pin=selection.sections.element;
const review=z.enum(['verified','unreviewed']);
const name=z.string().min(1).max(220);
const listing=pin.extend({slot:z.literal('listing'),checkedAt:pin.shape.checkedAt.datetime()});
const participant=z.object({
  side:z.enum(['home','away']),key:selection.key.refine(key=>key.startsWith('sports-team:espn:')),
  name,listing,reviewStatus:review,
  relation:z.object({
    id:z.string().regex(/^wmrel_[a-f0-9]{24}$/),revision:selection.revision.positive(),sourceId:pin.shape.sourceId,
    sourceObjectId:selection.objectId,targetObjectId:selection.objectId,type:z.literal('participates_in'),
    direction:z.literal('directed'),status:z.enum(['draft','verified']),
  }).strict(),
}).strict();
export const sportsGameTeamsResponseSchema=z.object({
  game:z.object({
    teamsAvailable:z.literal(true),objectId:selection.objectId,revision:selection.revision,name,kind:z.literal('match'),
    rootSourceId:pin.shape.sourceId,rootCheckedAt:pin.shape.checkedAt.datetime(),
    rootReviewStatus:review,exportPolicy:z.literal('prohibited'),expiresAt:selection.revision.positive(),
    panels:z.array(sportsReviewPanelSchema).min(1).max(2),
  }).strict(),
  digest,teams:z.array(participant).length(2),
}).strict().refine(({game:g,teams:[home,away]})=>
  home?.side==='home'&&away?.side==='away'&&
  new Set([g.objectId,home.listing.objectId,away.listing.objectId]).size===3&&
  new Set([g.rootSourceId,home.listing.sourceId,away.listing.sourceId,...g.panels.map(p=>p.sourceId)]).size===3+g.panels.length&&
  home.relation.id!==away.relation.id&&home.key!==away.key&&home.key.split(':')[2]===away.key.split(':')[2]&&
  g.panels.some(p=>p.slot==='event')&&g.panels.every(p=>p.slot==='event'||p.slot==='summary')&&
  new Set(g.panels.map(p=>p.slot)).size===g.panels.length&&
  [home,away].every(t=>t.relation.sourceObjectId===t.listing.objectId&&t.relation.targetObjectId===g.objectId&&
    t.relation.sourceId===g.rootSourceId&&t.listing.sourceId.startsWith('sports-desk:v2:'+t.listing.objectId+':listing:')&&
    t.listing.sourceId.endsWith(':'+t.listing.hash)));
export type SportsGameTeamsRequest=z.infer<typeof sportsGameTeamsRequestSchema>;
export type SportsGameTeamsResponse=z.infer<typeof sportsGameTeamsResponseSchema>;
