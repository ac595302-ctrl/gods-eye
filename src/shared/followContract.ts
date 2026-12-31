/** Following a record (4 Dec 2026): the shapes the server returns and every host shows. See
 * src/platform/memory/server/attention/follows.ts for the owner and its declared contract. */
export interface FollowChange{
 /** The canonical ID of the newly linked record. */
 id:string;label:string;kind:string;typeLabel:string;
 /** How it is linked to the followed record, in words ("mentions", "located in"). */
 link:string;
 /** When the link was written to Unified Memory (not when the event happened). */
 at:string}
export interface FollowReport{id:string;title:string;app:string;at:string}
export interface FollowChanges{
 links:FollowChange[];reports:FollowReport[];
 /** The record itself changed (a new revision) since the last look. */
 revised:boolean;
 /** Counted up to FOLLOW_COUNT_CAP; `more` is true when a list or count stopped at its cap. */
 newLinks:number;newReports:number;more:boolean;
 /** The newest change time, or null when nothing is new. */
 newestAt:string|null}
export interface FollowState{following:boolean;followedAt?:string;lastSeenAt?:string;changes?:FollowChanges}
export interface FollowSummary extends FollowState{objectId:string;label:string;typeLabel:string;kind:string;subtype:string;
 /** The record was withdrawn (or is no longer readable); the follow stays until the operator unfollows it. */
 withdrawn:boolean}
export const FOLLOW_COUNT_CAP=99;
export const FOLLOW_LIMIT=200;
