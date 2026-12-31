import {useEffect,useRef,useState} from 'react';
import TaskRunCard from '../../ask-ai/ui/research/TaskRunCard';
import {cancelReaderSelection,readReaderSelection,type ReaderSelectionProgress} from '../../../shared/readerSelection';

const POLL_MS=5000;
/** Progress of an explicit enrichment. Reads only; polling stops when the work does. Results
 * reach the map through its normal reload, which keeps the camera. */
export default function NeuralEnrichmentStatus({revisionIds,onResults}:{revisionIds:string[];onResults():void}){
 const [progress,setProgress]=useState<ReaderSelectionProgress|null>(null),[error,setError]=useState(''),[dismissed,setDismissed]=useState(false);
 const lastDone=useRef(-1),results=useRef(onResults);results.current=onResults;
 const key=revisionIds.join('|');
 useEffect(()=>{
  setDismissed(false);lastDone.current=-1;
  const owner=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  const read=async()=>{
   try{
    const next=await readReaderSelection(revisionIds,owner.signal);
    if(owner.signal.aborted)return;
    setProgress(next);setError('');
    if(lastDone.current>=0&&next.done>lastDone.current)results.current();
    lastDone.current=next.done;
    if(next.active)timer=setTimeout(()=>void read(),POLL_MS);
   }catch(reason){if(!owner.signal.aborted)setError(reason instanceof Error?reason.message:'Enrichment progress is unavailable.');}
  };
  void read();
  return()=>{owner.abort();if(timer)clearTimeout(timer);};
 },[key]);
 if(dismissed||(!progress&&!error))return null;
 const stop=()=>{void cancelReaderSelection(revisionIds).then(setProgress).catch(reason=>setError(reason.message));};
 const skipped=progress?progress.unavailable+progress.failed:0;
 const remaining=progress?Math.max(0,progress.total-progress.done-skipped):0;
 return <TaskRunCard surface="neural" testId="neural-enrichment-status" title="Enrichment" status={progress?.active?'Running':error?'Unavailable':'Finished'} running={Boolean(progress?.active)}
  detail={error||<>{progress!.active?'Enriching':'Enrichment finished'}: {progress!.done} of {progress!.total} articles{skipped?` · ${skipped} not analysed`:''}{progress!.active&&progress!.state==='budget'?' · waiting on the usage budget':''}</>}
  segments={progress?[{key:'done',state:'completed',weight:progress.done,label:progress.done+' enriched'},{key:'skipped',state:'failed',weight:skipped,label:skipped+' not analysed'},{key:'left',state:'waiting',weight:remaining,label:remaining+' left'}]:undefined}>
  {progress?.active?<button type="button" className="ge-btn ge-btn-small" onClick={stop}>Stop</button>:<button type="button" className="ge-btn ge-btn-small" onClick={()=>setDismissed(true)}>Dismiss</button>}
 </TaskRunCard>;
}
