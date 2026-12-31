import {ArrowUpRight, Telescope} from 'lucide-react';
import {useAppStore} from '../../../store/useAppStore';

/** Opens Predictions with this canonical record as the subject. Opening makes no model call;
 * the operator writes the question and presses Predict there. One button for every host. */
export const PREDICTABLE_GRAPH_TYPES=new Set(['person','organization','location','event','instrument']);
export default function PredictButton({subjectId,subjectLabel,className}:{subjectId:string;subjectLabel:string;className?:string}){
 const openWindow=useAppStore(state=>state.openWindow);
 return <button type="button" className={className} title="Ask a question about this record in Predictions" onClick={()=>openWindow('predictions','Predictions',{subjectId,subjectLabel},{width:1200,height:800})}>
  <Telescope size={14} aria-hidden="true"/>Predict<ArrowUpRight size={14} aria-hidden="true"/></button>;
}
