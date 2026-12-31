import {captureInvestigationReportOutputs} from '../../../shared/investigationReport';
import type {SavedResearchConversation} from '../../../shared/researchConversations';
export const captureReportWithOutputs=(chat:SavedResearchConversation)=>captureInvestigationReportOutputs(chat,async context=>{
 const response=await fetch('/api/analytics/outputs/'+encodeURIComponent(context.artifactId),{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Retained output unavailable.');return (await response.json()).artifact;
});
