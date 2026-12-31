import type {IntakeSource, IntakeUnit} from '../contracts/intake';

export type Pane='source'|'prepare'|'calculate'|'review';
/** Each source's last step, kept while the app runs: opening a result replaces the workbench, and closing it returns here. */
const panes=new Map<string,Pane>();
export const keepPane=(sourceId:string,pane:Pane)=>{panes.set(sourceId,pane);};
/** Before the source is read only the kept step is known; then an admitted source has no Prepare step and an unread image starts there. */
export const openingPane=(sourceId:string,source?:Pick<IntakeSource,'admission'|'format'>):Pane=>{
 const kept=panes.get(sourceId);
 if(source?.admission)return kept&&kept!=='prepare'?kept:'review';
 return kept??(source?.format==='image'?'prepare':'source');
};
/** Authored reports from the earlier report builder; the Reports tab shows only when some exist. */
export const savedReportFiles=<T extends {sourceApp:string;timestamp:number}>(files:readonly T[])=>files.filter(file=>['ANALYTICS ENGINE','analytics-engine'].includes(file.sourceApp)).sort((a,b)=>b.timestamp-a.timestamp);

export const sourceStateLabel = (source: IntakeSource) => source.admission?.withdrawnAt?'Withdrawn from Memory':({
  extracting: 'Extracting', mapping: 'Preparing records', ready: 'Ready to prepare',
  structuring: 'Codex working', review: 'Ready for review', admitted: 'Added to Memory',
  failed: 'Needs attention', interrupted: 'Interrupted',
}[source.status]);

export const sourceUnitLabel = (source: IntakeSource) => ['text','pdf','office','image','archive'].includes(source.format) ? source.unitCount===1?'passage':'passages' : source.unitCount===1?'record':'records';
export const unitLocation = (unit: IntakeUnit):string => {
 const loc=unit.locator;
 if(loc.kind==='office-paragraph')return `${loc.part==='word/document.xml'?'Document':loc.part==='content.xml'?'OpenDocument':loc.part.split('/').at(-1)} · paragraph ${loc.paragraph}${loc.start?' · continued':''}`;
 if(loc.kind==='office-slide')return `Slide ${loc.slide}${loc.notes?' notes':''} · paragraph ${loc.paragraph}${loc.start?' · continued':''}`;
 if(loc.kind==='office-cell')return `${loc.sheet} · ${loc.cell}${loc.cachedFormula?' · cached formula':''}${loc.start?' · continued':''}`;
 if(loc.kind==='image-text')return 'Image · recognized text';
 if(loc.kind==='pdf-page')return `Page ${loc.page}${unit.textOrigin?' · recognized text':''}`;
 if(loc.kind==='text-range')return `Lines ${loc.lineStart}–${loc.lineEnd}`;
 if(loc.kind==='document-text')return `Extracted lines ${loc.lineStart}–${loc.lineEnd}`;
 if(loc.kind==='archive-member')return `${loc.member} · lines ${loc.lineStart}–${loc.lineEnd}`;
 return 'record' in loc?`Record ${loc.record}`:'Extracted source text';
};
export const sourceSize = (source: IntakeSource) => source.bytes < 1024 * 1024
  ? `${(source.bytes / 1024).toFixed(1)} KB` : `${(source.bytes / (1024 * 1024)).toFixed(1)} MB`;
export const sourceUpdated = (source: IntakeSource) => new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
}).format(new Date(source.updatedAt));

export type SourceFocus={unitId:string;quote:string;column?:number};
