import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {ResolvedGraphHandoff} from '../../../../shared/graphHandoff';
import {useGraphConsumer} from '../../runtime/graphConsumerArrival';
import GraphEvidence from './GraphEvidence';
import {isDeskTicket,type DeskOffer} from '../../runtime/deskDocumentClient';
import DeskDocumentOffer from './DeskDocumentOffer';

/** Mount only in the active report/sheet tab. The existing consumer hook owns
 * the source ticket and clears/revalidates the short display lease. */
type Props={ticket:unknown;kind:'report'|'sheet';options?:ReactNode;destinationName:string;destinationKey:string;
  accept(graph:ResolvedGraphHandoff|DeskOffer,signal:AbortSignal):Promise<void>;onDone():void;onCancel():void;disabled?:boolean};
export default function GraphArrivalPanel(props:Props){
  if(isDeskTicket(props.ticket))return <DeskDocumentOffer key={props.ticket} {...props} ticket={props.ticket}/>;
  return <OrdinaryGraphArrival {...props}/>;
}
function OrdinaryGraphArrival({ticket,kind,options,accept,onDone,onCancel,disabled=false}:Props){
  const arrival=useGraphConsumer(ticket,kind);
  const job=useRef<AbortController|null>(null);
  const ephemeral=!!arrival?.ephemeral;
  // Opening the inspected view and inserting it are separate operator actions.
  const acknowledge=arrival?.acknowledge;
  useEffect(()=>{if(arrival?.status==='ready')acknowledge?.();},[arrival?.status,acknowledge]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>()=>job.current?.abort(),[ticket,kind]);
  useEffect(()=>{if(arrival?.status!=='ready')job.current?.abort();},[arrival?.status]);
  const add=async()=>{
    if(!arrival||arrival.status!=='ready'||!arrival.graph||busy||job.current||disabled||ephemeral)return;
    const controller=new AbortController();job.current=controller;setBusy(true);setError('');
    try{
      await accept(arrival.graph,controller.signal);
      arrival.remove();onDone();
    }catch(problem){if(!controller.signal.aborted)setError(problem instanceof Error?problem.message:'The graph reference could not be placed.');}
    finally{if(job.current===controller){job.current=null;setBusy(false);}}
  };
  return <section className="graph-arrival" aria-label="Accept selected graph">
    <header><h2>{ephemeral?'Temporary graph':kind==='report'?'Add graph to report':'Add graph worksheet'}</h2>
      <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={()=>{arrival?.remove();onCancel();}}>Cancel</button></header>
    <div className="graph-arrival-body">
      {arrival?.status==='ready'&&arrival.graph?<>{!ephemeral&&options&&<fieldset disabled={busy} className="graph-arrival-options" style={{border:0,padding:0,minWidth:0}}>{options}</fieldset>}<GraphEvidence graph={arrival.graph}/></>:
        <p role="status">{arrival?.status==='loading'?'Checking the selected graph…':'The selection is unavailable. Return to Neural Map and choose the graph again.'}</p>}
      {error&&<p className="graph-reference-status" role="alert">{error}</p>}
    </div>
    <footer className="graph-arrival-footer"><span className="graph-evidence-note">{ephemeral?'Temporary operator assertions · view only':'Saves a reference. Each view checks source access.'}</span>
      {arrival?.canReturn&&<button type="button" className="ge-btn" disabled={busy} onClick={()=>arrival.returnToOrigin()}>Return to Neural Map</button>}
      {!ephemeral&&<button type="button" className="ge-btn ge-btn-primary" disabled={busy||disabled||arrival?.status!=='ready'} onClick={()=>void add()}>{busy?'Checking and saving…':kind==='report'?'Accept in report':'Accept worksheet'}</button>}
    </footer>
  </section>;
}
