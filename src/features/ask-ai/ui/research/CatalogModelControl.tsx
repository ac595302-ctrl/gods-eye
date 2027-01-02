import React,{useEffect} from 'react';
import { lazy } from '../../../../platform/lazyView';
import {shownEffort} from '../../runtime/researchSelection';
import {keepShownModel,shownModel,shownModelKey,shownModelWords} from '../../runtime/shownModel';
import ModelPickerControl from '../../../../components/ai/ModelPickerControl';
const ModelReasoningPicker=lazy(()=>import('./ModelReasoningPicker'));
const preloadPicker=()=>{void ModelReasoningPicker.preload();};
type Props=Omit<React.ComponentProps<typeof ModelReasoningPicker>,'onClose'|'startOnModels'>&{label?:string;dialogLabel?:string;openRequest?:number;
 /** Where this choice is kept, when two buttons share it or one label stands in many places. */
 place?:string;
 /** What the person chose there; empty for the default of that place. */
 chosen?:{model?:string;effort?:string};
 /** The catalogue no longer has this model or this level, and the place refuses to run it. */
 unavailable?:boolean};
/** Discovery and exact run settings stay with each feature; presentation is shared. */
export default function CatalogModelControl({label='Model and reasoning',dialogLabel,openRequest,place,chosen,unavailable,...props}:Props){
 // Fetch the menu when a control appears, before an engine check can hold up the next click.
 useEffect(preloadPicker, []);
 // One label rule, the same level the popover shows: model · reasoning. While the list is read the words stay the same, so
 // the field beside them keeps its width; the popover says that it is reading.
 const {level}=shownEffort(props.model,props.effort);
 const key=shownModelKey(place||label,props.engineId,chosen?.model,chosen?.effort);
 const live=props.model?.name?unavailable?props.model.name+': choose a level':props.model.name+(level?` · ${level}`:''):'';
 const status=props.engine||props.engines.find(item=>item.id===props.engineId),listed=Boolean(status?.models?.length);
 const waits=Boolean(props.loading)||!listed&&(Boolean(props.error)||!status);
 const words=shownModelWords({live,kept:live?'':shownModel(key),chosen:Boolean(chosen?.model),waits,listed}),selection=words||'Choose model';
 useEffect(()=>{if(!waits||live)keepShownModel(key,words);},[key,words,waits,live]);
 return <ModelPickerControl label={label} dialogLabel={dialogLabel} selection={selection} openRequest={openRequest} disabled={props.disabled} onIntent={preloadPicker}>{(close,requested)=><React.Suspense fallback={<p role="status">Loading choices for {selection}…</p>}><ModelReasoningPicker {...props} startOnModels={requested} onClose={close}/></React.Suspense>}</ModelPickerControl>;
}
