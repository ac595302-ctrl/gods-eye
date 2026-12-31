import {useEffect, useRef} from 'react';

/** One deadline, even for an idle reader. A restored, sleeping or background
 * window can miss its timer, so also enforce the deadline when it returns. */
export function useReaderExpiry(expiresAt:string|null|undefined, expired:()=>void) {
  const callback=useRef(expired);
  callback.current=expired;
  useEffect(()=>{
    if(!expiresAt)return;
    const deadline=Date.parse(expiresAt);
    let timer:number|undefined,done=false;
    const check=()=>{
      if(done)return;
      window.clearTimeout(timer);
      const left=deadline-Date.now();
      if(!Number.isFinite(left)||left<=0){
        done=true;
        callback.current();
        return;
      }
      timer=window.setTimeout(check,Math.min(left,2_000_000_000));
    };
    check();
    window.addEventListener('pageshow',check);
    document.addEventListener('visibilitychange',check);
    return()=>{
      done=true;
      window.clearTimeout(timer);
      window.removeEventListener('pageshow',check);
      document.removeEventListener('visibilitychange',check);
    };
  },[expiresAt]);
}
