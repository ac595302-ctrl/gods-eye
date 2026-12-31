import type {SportsReviewRow,SportsReviewPanel} from './sportsReview';
import {z} from 'zod';

const id=z.string().regex(/^wmobj_[a-f0-9]{24}$/);
const rev=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const version=z.string().min(1).max(128);
const proof=z.object({objectId:id,revision:rev,slot:z.string().regex(/^(listing|event|summary|profile|statistics|schedule(?:-\d{4})?)$/),
  sourceId:z.string().startsWith('sports-desk:v2:').max(220),generation:rev,contentRevision:version,policyRevision:version,
  checkedAt:z.string().max(40),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
/** A current selected section, never a generic graph request or a raw provider body. */
export const sportsGraphSelectionSchema=z.object({
  version:z.literal(2),kind:z.literal('sports-section'),origin:z.literal('global-feed'),destination:z.literal('neural-map'),
  key:z.string().regex(/^sports-(?:match|team):espn:[a-z0-9._-]{1,28}\/[a-z0-9._-]{1,48}:[A-Za-z0-9._-]{1,64}$/i),
  objectId:id,revision:rev,sections:z.array(proof).min(2).max(3),
}).strict();
export type SportsGraphSelection=z.infer<typeof sportsGraphSelectionSchema>;
export type SportsGraphRow=SportsReviewRow;
export type SportsGraphPanel=SportsReviewPanel;
export type SportsGraphDisplay={objectId:string;name:string;kind:'match'|'team';revision:number;rootSourceId:string;rootCheckedAt:string;rootReviewStatus:'verified'|'unreviewed';exportPolicy:'allowed'|'restricted'|'prohibited';teamsAvailable?:true;expiresAt:number;panels:SportsGraphPanel[]};
