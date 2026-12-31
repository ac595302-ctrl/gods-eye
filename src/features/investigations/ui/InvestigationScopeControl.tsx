import {Search,X} from 'lucide-react';
import {openInvestigationWorkspace} from './investigationSelection';
import {selectInvestigation,useInvestigationLens} from './investigationScopeStore';
import './investigationScopeControl.css';
/** A compact explanation of an active cross-app filter beside local controls. */
export default function InvestigationScopeControl(){
 const lens=useInvestigationLens();if(!lens.id)return null;
 const subjects=[...(lens.focus?.entities?.map(entity=>entity.label)||[]),...(lens.focus?.terms||[])];
 const label=subjects[0]|| (lens.anchors.urls.length||lens.anchors.pinnedIds.length?'Pinned evidence':lens.focus?.publicationRange?'Publication dates':lens.state==='loading'?'Loading scope…':'Investigation');
 const extra=Math.max(0,subjects.length-1),title='Shared investigation filter: '+[...subjects,...(lens.focus?.publicationRange?['Publication dates']:[])].join(', ');
 return <div className="investigation-scope-control" role="group" aria-label="Shared reporting filter"><button type="button" title={title} aria-label={'Open shared scope: '+label} onClick={()=>openInvestigationWorkspace()}><Search size={14}/><span>Scope: {label}{extra?' +'+extra:''}</span></button><button type="button" title="Clear the shared investigation filter across Feed, Timeline and World Map. Saved investigation unchanged." aria-label="Show all reporting" onClick={()=>selectInvestigation('')}><X size={14}/></button></div>;
}
