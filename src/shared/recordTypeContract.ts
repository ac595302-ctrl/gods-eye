/** Shared shapes for record type contracts, record dossiers and the attention list (22 Nov 2026). The server owns
 * the definitions (platform/memory/server/types/recordTypes.ts); views receive these descriptors and never SQL. */
export type RequirementNeed='required'|'expected'|'optional';
export interface RequirementDescriptor{key:string;label:string;need:RequirementNeed;kind:'fact'|'link';unit?:string;note?:string;relationTypes?:string[];
 /** The type's own need when the operator changed it (23 Nov); absent when unchanged. */
 defaultNeed?:RequirementNeed}
export interface RecordTypeDescriptor{id:string;label:string;plural:string;description:string;separate?:string;requirements:RequirementDescriptor[]}
export interface RecordRequirementState extends RequirementDescriptor{present:boolean;value?:string;count?:number}
export interface RecordFacts{type:RecordTypeDescriptor;requirements:RecordRequirementState[];missingRequired:number;missingExpected:number}
export interface TypeCoverage{type:string;label:string;plural:string;records:number;
 requirements:Array<{key:string;label:string;need:RequirementNeed;kind:'fact'|'link';met:number;missing:number;/** What a record lacks, after "has no": "date", "publication date". */phrase:string;defaultNeed?:RequirementNeed}>}
export interface CoverageGapPage{type:string;key:string;label:string;records:Array<{id:string;label:string;updatedAt:string}>;hasMore:boolean;offset:number}

export type TimePrecision='year'|'month'|'day'|'time';
export interface JourneyEntry{id:string;label:string;kind:string;subtype:string;typeLabel:string;link:string;
 time?:{value:string;iso:string;precision:TimePrecision;basis:'occurrence'|'publication'};
 /** A reported time that is not a date ("Monday"), kept as written. */
 reportedAs?:string;milestone:boolean}
export interface RecordJourney{dated:JourneyEntry[];undated:JourneyEntry[];total:number;truncated:boolean}

export type HistoryKind='created'|'received'|'changed'|'renamed'|'merged'|'action'|'review';
export interface HistoryEntry{at:string;kind:HistoryKind;text:string;detail?:string;by?:string;sourceId?:string}

export type AttentionRule='review-required'|'identity-review'|'news-review'|'news-failed'|'chain-changed'|'withdrawn-with-source'|'cause-without-mechanism'|'task-due'|'coverage-gap'|'health-defect'
 |'relation-candidate'|'investigation-source-changed'|'evidence-watch-stopped'|'market-rule'
 /** A record the operator follows has something new since their last look (attention/follows.ts, 4 Dec 2026). */
 |'followed';
export type AttentionOpen=
 {kind:'record';objectId:string;focus?:'attention'|'chain'|'facts'|'links'|'following'}
 |{kind:'identity-review'}
 |{kind:'news-review';status:'pending'|'failed'}
 |{kind:'coverage';type:string;key:string}
 |{kind:'health';check?:string}
 |{kind:'removed'}
 |{kind:'task';taskId:string}
 |{kind:'investigation';conversationId:string}
 /** Stock Desk on one instrument (a fired market rule). */
 |{kind:'market';symbol:string};
export interface AttentionItem{key:string;rule:AttentionRule;group:'review'|'changed'|'gaps'|'tasks';objectId?:string;title:string;typeLabel:string;
 reason:string;facts:string[];since?:string;dueAt?:string;owner:string;
 priority:{score:number;because:string[]};open:AttentionOpen&{label:string};
 /** Inline write-backs this item supports besides defer and dismiss. */
 confirm?:boolean;complete?:boolean;examples?:Array<{id:string;label:string}>}
export interface AttentionList{checkedAt:string;items:AttentionItem[];total:number;/** Deferred until a date; handled = marked done or dismissed, until their facts change. */
 hidden:{deferred:number;handled:number};
 counts:Record<AttentionItem['group'],number>;limits:string[];
 /** True while coverage and health are being counted in the background; countedAt is the snapshot's time. */
 counting:boolean;countedAt?:string}
export type AttentionActionKind='done'|'deferred'|'dismissed'|'reopened'|'comment';
export type RecordActionKind=AttentionActionKind|'confirmed'|'rejected'|'milestone'|'unmilestone';
export interface RecordDossier{schema:'gods-eye.record-dossier/v1';objectId:string;facts:RecordFacts|null;untypedReason?:string;
 journey:RecordJourney|null;history:HistoryEntry[];historyTruncated:boolean;attention:AttentionItem[];
 /** Links a producer proposed for this record that failed validation and wait for the operator (23 Nov). */
 suggestedLinks?:SuggestedLink[];
 /** Identity decisions with other records, one tracked status per pair (identity/mergeLifecycle.ts, 23 Nov). */
 identity?:IdentityLifecycle[]}
export type IdentityStage='suggested'|'merged'|'merged-again'|'undone'|'split'|'kept-separate';
export interface IdentityLifecycle{key:string;other:{id:string;label:string;live:boolean};state:IdentityStage;summary:string;
 steps:Array<{stage:IdentityStage;at:string;actor?:string;reason?:string;mergeId?:string;score?:number;timeKnown?:boolean}>;latestMergeId?:string}
/** A staged link: it is not in the graph until the operator accepts it. Accept is offered only when the link type
 * and both ends are valid and the only problem is a missing quoted passage. */
export interface SuggestedLink{id:string;source:{id:string;label:string;kind:string};target:{id:string;label:string;kind:string};
 relationType:string;relationLabel:string;reason:string;acceptable:boolean;evidence:string[];proposedBy:string;createdAt:string}
