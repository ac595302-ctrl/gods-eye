import {investigationContextSchema,investigationContextKey,type InvestigationContext} from '../../../shared/investigationContext';
import {pinnedContextVersion} from '../../../shared/investigationChecks';
import {capturedSourceReferences,reportsReferencingSource,type ReportSourceReference} from '../../report-studio/runtime/reportSourceImpact';
import {studioReportSchema} from '../../report-studio/contracts/report';
import type {NotepadNote} from '../../../store/useNotepadStore';
import type {AppData} from '../../../store/useAppStore';
export type LocalSourceReference=ReportSourceReference&{kind:'report'|'note'|'file'|'investigation'};
function refs(raw:unknown,context:InvestigationContext){
 const seen=new Set<string>();return(Array.isArray(raw)?raw.slice(0,24):[]).flatMap(ref=>{const parsed=investigationContextSchema.safeParse(ref?.context);if(!parsed.success)return[];return capturedSourceReferences(parsed.data,context).filter(value=>{const key=JSON.stringify(value);if(seen.has(key))return false;seen.add(key);return true;});});
}
export function noteAndFileReferences(notes:readonly NotepadNote[],files:readonly AppData[],context:InvestigationContext):LocalSourceReference[]{
 return [...notes.flatMap(note=>{const references=refs(note.sourceRefs,context);return references.length?[{kind:'note' as const,reportId:note.id,title:note.title,updatedAt:note.updatedAt,references,citationOnly:false}]:[];}),...files.flatMap(file=>{
  const content=file.content||{},data=content.data??content;let references=refs(data.sourceRefs,context);
  if(data.schema==='gods-eye.report-studio.v1'){const {schema,...raw}=data;const report=studioReportSchema.safeParse(raw);if(report.success){const match=reportsReferencingSource([report.data],context)[0];if(match)return[{...match,kind:'file' as const,reportId:file.id,title:content.name||match.title,updatedAt:file.timestamp}];}}
  return references.length?[{kind:'file' as const,reportId:file.id,title:content.name||data.title||'Saved file',updatedAt:file.timestamp,references,citationOnly:false}]:[];
 })].sort((a,b)=>b.updatedAt-a.updatedAt||a.reportId.localeCompare(b.reportId));
}
