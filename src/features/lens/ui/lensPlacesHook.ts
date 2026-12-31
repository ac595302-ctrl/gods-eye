import {useMemo} from 'react';
import {lensPlaces} from '../contracts/lens';
import {useLens} from './lensSession';

/** Every place that something ties to the open picture. One chosen earlier (a saved finding, a name that was typed) stays
 * in the list when the searches that proposed the others have not run again. */
export function useLensPlaces(){
 const picture=useLens(state=>state.picture),decisions=useLens(state=>state.decisions),reading=useLens(state=>state.lookUp.reading),chosen=useLens(state=>state.place),references=useLens(state=>state.references),web=useLens(state=>state.web);
 return useMemo(()=>{
  const found=lensPlaces(picture,Object.values(decisions).flatMap(item=>item.match?[item.match]:[]),reading,[...Object.values(references),...Object.values(web)].flatMap(item=>item.matches));
  return chosen&&!found.some(place=>place.id===chosen.id)?[chosen,...found]:found;
 },[picture,decisions,reading,references,web,chosen]);
}
