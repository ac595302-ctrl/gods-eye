import {useEffect,useState} from 'react';
import {Database,Plus} from 'lucide-react';
import type {IntakeCandidate} from '../contracts/intake';
import type {ResearchIdentityMatch} from '../../../shared/researchIdentity';
import {intakeClient} from './intakeClient';
export default function IdentityResolution({sourceId,candidate,disabled,choose}:{sourceId:string;candidate:IntakeCandidate;disabled:boolean;choose(targetObjectId?:string):void}){
 const [matches,setMatches]=useState<ResearchIdentityMatch[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 useEffect(()=>{setMatches([]);setError('');if(!candidate.identifier)return;const controller=new AbortController();setLoading(true);
  void intakeClient.matches(sourceId,candidate.id,controller.signal).then(value=>{if(!controller.signal.aborted)setMatches(value.matches);}).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();
 },[sourceId,candidate.id,candidate.identifier?.kind,candidate.identifier?.value]);
 if(['claim','event'].includes(candidate.entityType))return <p className="analytics-new-identity">Accepting retains this source-backed {candidate.entityType} as unreviewed. It does not verify its claim or merge it with an existing event.</p>;
 if(!candidate.identifier)return <p className="analytics-new-identity">No exact identifier supplied. Accepting creates a new source-bound identity; names are not merged.</p>;
 return <section className="analytics-identity-resolution" aria-label="Choose identity destination">
  <h4>Identity in Memory</h4><p className="analytics-identity-key">{candidate.identifier.kind} · <code>{candidate.identifier.value}</code></p>
  {loading?<p role="status" className="ge-late">Checking exact identifiers…</p>:error?<p role="alert">{error}</p>:<>
   {matches.map(match=><button key={match.objectId} disabled={disabled} aria-pressed={candidate.resolution?.objectId===match.objectId} onClick={()=>choose(match.objectId)}><Database size={16}/><span><strong>{match.label}</strong><small>Exact {match.identifier.kind} · {match.sourceCount} retained source{match.sourceCount===1?'':'s'}</small></span></button>)}
   {!matches.length&&<p>No compatible, source-backed identity found in this local workspace. Name matches are not used.</p>}
   <button disabled={disabled} aria-pressed={candidate.decision==='accepted'&&!candidate.resolution} onClick={()=>choose()}><Plus size={16}/><span><strong>Accept as a new identity</strong><small>Keep a separate source-bound record</small></span></button>
  </>}
  <p>An exact identifier suggests a target; choosing it attaches this quoted source. It does not verify ownership, claims or the person behind an address.</p>
 </section>;
}
