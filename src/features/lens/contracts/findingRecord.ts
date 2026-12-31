import {lensCloseness,LENS_CLOSENESS_LABELS,LENS_SOURCE_LABELS,LENS_SAVED_FIELDS,LENS_SAVED_FIELD_CHARS,type LensFinding,type LensMatch,type LensPicture,type LensTextLine} from './lens';

export function fileEvidence(picture:LensPicture,text:LensTextLine[]|null){
 const file=picture.file;
 return {pictureName:picture.name,imageSha256:picture.sha256,...(picture.hash?{hash:picture.hash}:{}),width:picture.width,height:picture.height,
  text:(text||[]).filter(line=>line.confidence>=.3).map(line=>line.text).slice(0,120),codes:picture.codes.map(code=>code.value),
  metadata:picture.metadata,...(file?{file:{...file,fields:file.fields.slice(0,LENS_SAVED_FIELDS).map(field=>({...field,value:field.value.slice(0,LENS_SAVED_FIELD_CHARS)}))}}:{})};
}

export const LENS_FEATURE='lens-findings';
export const lensRecordId=(sha256:string)=>`lens:${sha256.slice(0,40)}`;

const named=(finding:LensFinding)=>finding.subjects.filter(item=>item.label&&item.label!=='Not settled');
const chosenFrom=(match:LensMatch)=>{const near=lensCloseness(match);return `${LENS_SOURCE_LABELS[match.source]}${near==='unmeasured'?'':`, ${LENS_CLOSENESS_LABELS[near].toLowerCase()}`}`;};
/** Plain sentences that say who claims what, so a reader (or a later search) never takes a guess for a fact. */
export function findingSummary(finding:LensFinding){
 const lines=named(finding).map(item=>item.basis==='match'&&item.match?`${item.label}: chosen by the operator from ${chosenFrom(item.match)}${item.match.url?` (${item.match.url})`:''}.`
  :item.basis==='ai'?`${item.label}: read by ${finding.model||'the model'} and accepted by the operator.`:`${item.label}: labelled by the operator.`);
 const ruled=finding.subjects.flatMap(item=>item.rejected.map(other=>other.title));
 if(ruled.length)lines.push(`Ruled out by the operator: ${[...new Set(ruled)].slice(0,8).join('; ')}.`);
 if(finding.place)lines.push(`Place chosen by the operator: ${finding.place.name} (${finding.place.lat.toFixed(4)}, ${finding.place.lng.toFixed(4)}), ${finding.place.basis==='file'?'from the file’s own position':finding.place.basis==='match'?'from the chosen match':finding.place.basis==='likeness'?'from close-looking photographs taken there':finding.place.basis==='operator'?'named by the operator':'proposed by the model'}.`);
 if(finding.sun)lines.push(`Sun check for ${finding.sun.place} on ${finding.sun.date}: ${finding.sun.answer}`);
 if(finding.summary)lines.push(`Model reading, not verified: ${finding.summary}`);
 const read=finding.lookUp?.reading;
 if(read?.subjects.length)lines.push(`The model's names, not verified: ${read.subjects.map(item=>`${item.label} (${item.certainty})`).join('; ')}.`);
 if(read?.when)lines.push(`The model's date estimate, not verified: ${read.when.estimate}.`);
 if(finding.text.length)lines.push(`Words in the picture: ${finding.text.slice(0,24).join(' · ').slice(0,900)}`);
 if(finding.file?.findings.length)lines.push(`The file says, not verified: ${finding.file.findings.map(item=>item.title).join('; ')}.`);
 for(const item of finding.followUps||[])lines.push(`Public records on ${item.subject}: ${item.answer}`);
 if(finding.sourceUrl)lines.push(`Opened from ${finding.sourceUrl}.`);
 if(finding.cutouts?.length)lines.push(`Cut-outs kept in Unified Files: ${finding.cutouts.map(item=>item.name).join('; ')}.`);
 return lines.join('\n')||`Picture “${finding.pictureName}”, not labelled yet.`;
}
export function findingRecord(finding:LensFinding,original:{id:string;sha256:string;bytes:number},parents:string[],now=Date.now()){
 const labels=named(finding).map(item=>item.label),title=labels.length?`${labels.slice(0,3).join(', ')}${finding.place?`, ${finding.place.name}`:''}`:finding.pictureName;
 const id=lensRecordId(finding.imageSha256);
 return {item:{id,type:'image_finding',scope:id,timestamp:now,content:{title:title.slice(0,200),summary:findingSummary(finding),originalId:original.id,originalSha256:original.sha256,originalBytes:original.bytes,finding}},
  options:{memory:{record:'image_finding' as const,labels:['Lens',...labels].slice(0,12),titleFields:['content.title'],...(parents.length?{parentRecordIds:parents}:{}),
   ...(finding.place?{place:{lat:finding.place.lat,lng:finding.place.lng,label:finding.place.name}}:{})}}};
}
