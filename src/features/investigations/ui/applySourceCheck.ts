import type {IntelAnnotation} from '../../../shared/intelInvestigation';
import {contextCheckBaseline,pinnedContextVersion,type InvestigationCheck} from '../../../shared/investigationChecks';

/** Keep the latest change needing attention even if a subsequent check fails.
 * Re-checking the same observed version never creates another queue item. */
export function applySourceCheck(item:IntelAnnotation,check:InvestigationCheck):IntelAnnotation{
 if(!item.context||check.baseline!==contextCheckBaseline(item.context))throw Error('Source changed while checking. Refresh the investigation.');
 let contextChange=item.contextChange;
 // Older saved checks captured a changed state without the observed hash.
 // Preserve that pending work honestly, including when the next read fails.
 if(!contextChange&&item.contextCheck?.state==='changed'&&!item.contextCheck.observedVersion&&pinnedContextVersion(item.context)){
  contextChange={baseline:check.baseline,firstDetectedAt:item.contextCheck.checkedAt,detectedAt:item.contextCheck.checkedAt,state:'changed',updates:1};
 }
 const previous=item.contextCheck?.observedVersion||contextChange?.observedVersion||pinnedContextVersion(item.context);
 if(check.observedVersion&&(check.observedVersion!==previous||contextChange&&!contextChange.observedVersion)){
  const pending=contextChange&&!contextChange.reviewedAt;
  contextChange={baseline:check.baseline,observedVersion:check.observedVersion,
   firstDetectedAt:pending?contextChange.firstDetectedAt:check.checkedAt,detectedAt:check.checkedAt,
   state:check.state==='unchanged'?'restored':'changed',updates:pending?Math.min(1000000,contextChange.updates+1):1};
 }
 return {...item,contextCheck:check,...(contextChange?{contextChange}:{})};
}
