import {sealDeskReference,type DeskOffer} from './deskDocumentClient';
import {graphHandoffVerification,type ResolvedGraphHandoff} from '../../../shared/graphHandoff';
import {matchesDisplay} from '../../../shared/matchesDisplayGraph';
import {graphBindingSchema,graphReferenceSchema,sameGraphBinding,type GraphBinding,type GraphReference} from '../../../shared/graphReference';

async function send(body:unknown,signal:AbortSignal){
  const response=await fetch('/api/world-memory/graph-reference',{method:'POST',credentials:'same-origin',
    redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15_000)]),
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error(response.status===422?'Choose fewer records and links.':
    response.status===403?'This graph cannot be used in this document.':'This graph is unavailable or its sources changed.');
  const value=await response.json();
  signal.throwIfAborted();return value;
}
const invalid=()=>Error('The selected graph does not match this document.');
/** Call only from the insertion confirmation. Require the same destination owner
 * and editing revision after this returns, before committing the one sidecar. */
export async function sealGraphReference(graph:ResolvedGraphHandoff|DeskOffer,binding:GraphBinding,signal:AbortSignal):Promise<GraphReference>{
  if('type' in graph&&graph.type==='desk-reference')return sealDeskReference(graph,binding,signal);
  if(!('stage' in graph))throw invalid();
  const exact=graphHandoffVerification(graph);
  if(graph.stage!=='verify'||graph.consumer!==binding.kind||!matchesDisplay(exact,graph))throw invalid();
  const reference=graphReferenceSchema.parse(await send({action:'seal',binding:graphBindingSchema.parse(binding),
    confirm:true,selection:exact},signal));
  if(!sameGraphBinding(binding,reference))throw invalid();
  return reference;
}
/** Derive binding from the current host and inserted element, not a copied sidecar. */
export async function reopenGraphReference(reference:GraphReference,binding:GraphBinding,signal:AbortSignal):Promise<ResolvedGraphHandoff>{
  if(reference.version!==1||!sameGraphBinding(binding,reference))throw invalid();
  const graph=await send({action:'open',binding:graphBindingSchema.parse(binding),reference:graphReferenceSchema.parse(reference)},signal);
  if(!graph||graph.stage!=='verify'||graph.consumer!==binding.kind||graph.destination!=='report-studio'||
    !matchesDisplay(graphHandoffVerification(graph),graph))throw invalid();
  return graph;
}
