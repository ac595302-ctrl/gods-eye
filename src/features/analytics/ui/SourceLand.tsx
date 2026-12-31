import {Suspense,useMemo} from 'react';
import { lazy } from '../../../platform/lazyView';
import {locatedScene,sceneBox} from '../../../components/nodeEngine/located/locatedScene';
import {useLocatedContext} from '../../../components/nodeEngine/located/useLocatedContext';
import type {IntakeSource,IntakeUnit} from '../contracts/intake';
import {sourceGeography} from './sourceGeography';
import {sourcePoints} from './sourceLandPoints';
import {unitLocation} from './sourcePresentation';

const NodeEngineCanvas=lazy(()=>import('../../../components/nodeEngine/NodeEngineCanvas'));
const WORLD={west:-180,south:-90,east:180,north:90};

/** A table source's rows on the land (the located standard shared with Neural Map's layer editing): the ground,
 * borders and towns of the rows' own box, each row standing where its columns say. Selecting a row's model shows it in
 * the table. Rows on the current page only; reading the land never changes the source or Memory. */
export default function SourceLand({source,units,onPick}:{source:IntakeSource;units:readonly IntakeUnit[];onPick(unitId:string):void}){
 const geography=useMemo(()=>sourceGeography(source.headers,units.map(unit=>unit.values||[])),[source.headers,units]);
 const points=useMemo(()=>geography?sourcePoints(source.id,source.headers,units.map(unit=>({id:unit.id,location:unitLocation(unit),values:unit.values||[]})),geography):[],[geography,source.id,source.headers,units]);
 const box=useMemo(()=>points.length?sceneBox(points,WORLD):null,[points]);
 const context=useLocatedContext(box);
 const scene=useMemo(()=>context&&points.length?locatedScene({title:`${source.name} on the land`,points,terrain:context.terrain,outlines:context.outlines,towns:context.towns,box:context.box,source:source.name,
  legend:`${points.length.toLocaleString()} ${points.length===1?'row':'rows'} on this page${geography?.unplaced?`; ${geography.unplaced} without a position`:''}${geography?.models?', each as the model for its kind':', each as a pin'}.`,
  note:`Rows from ${source.name}, placed by their ${source.headers[geography!.lat]} and ${source.headers[geography!.lng]} columns`}):null,[context,points,source.name,source.headers,geography]);
 if(!geography||!points.length)return <p className="analytics-land-empty" role="status">No row on this page has a position.</p>;
 return <div className="analytics-land" aria-label="Rows on the land">
  {scene?<Suspense fallback={null}><NodeEngineCanvas scene={scene} fill keepView onPick={node=>{const id=node?.ref.id||'';if(id.startsWith(`${source.id}:`))onPick(id.slice(source.id.length+1));}}/></Suspense>
   :<p className="analytics-land-empty" role="status">Reading the ground, borders and towns for these rows…</p>}
  {context?.notes.length?<p className="analytics-land-note" role="status">{context.notes.join(' · ')}</p>:null}
 </div>;
}
