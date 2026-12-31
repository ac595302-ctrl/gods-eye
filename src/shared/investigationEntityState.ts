import type {ResolvedInvestigationEntity} from './investigationLens';
/** F-027: a deleted, missing, or withheld (rejected/quarantined) record scopes nothing. */
export const investigationEntityUsable=(entity:{state:ResolvedInvestigationEntity['state']}|undefined)=>!entity||entity.state==='active'||entity.state==='merged';
