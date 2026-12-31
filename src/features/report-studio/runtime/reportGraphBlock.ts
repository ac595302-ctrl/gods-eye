import {graphReferenceSchema,type GraphReference} from '../../../shared/graphReference';
import type {StudioReport} from '../contracts/report';
import {isMapReport} from '../contracts/reportScope';
import {insertReportFence} from './reportBlockInsert';

export const GRAPH_FENCE='godseye-graph-ref-v1';
const marker=(id:string)=>['```'+GRAPH_FENCE,id,'```'].join('\n');
export function graphElementIds(answer:string){
  return [...answer.matchAll(/^\s*```godseye-graph-ref-v1\s*\n([A-Za-z0-9-]{1,180})\s*\n\s*```\s*$/gmi)].map(match=>match[1]);
}
export function insertGraphReference(report:StudioReport,ref:GraphReference,section?:number):StudioReport {
  const checked=graphReferenceSchema.parse(ref);
  if(checked.kind!=='report'||checked.documentId!==report.id||isMapReport(report)||report.flowParents?.length)throw Error('Choose an ordinary report for this protected graph reference.');
  const references=report.graphReferences||[];
  if(references.length>=8||references.some(item=>item.elementId===ref.elementId)||graphElementIds(report.answer).includes(ref.elementId))throw Error('This graph element is already present or the report is full.');
  return {...report,answer:insertReportFence(report.answer,marker(ref.elementId),section),graphReferences:[...references,checked],
    updatedAt:Math.max(Date.now(),report.updatedAt+1)};
}
export function removeGraphReference(report:StudioReport,elementId:string):StudioReport {
  const held=report.graphReferences?.find(ref=>ref.elementId===elementId);
  if(!held||graphElementIds(report.answer).filter(id=>id===elementId).length!==1)throw Error('The graph block changed. Reopen the saved report.');
  const references=report.graphReferences!.filter(ref=>ref.elementId!==elementId);
  const answer=report.answer.replace(marker(elementId),'');
  const {graphReferences:_old,...other}=report;
  return {...other,answer,...(references.length?{graphReferences:references}:{}),updatedAt:Math.max(Date.now(),report.updatedAt+1)};
}
