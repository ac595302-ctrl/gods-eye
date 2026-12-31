import {useEffect,useState} from 'react';
type Status=Awaited<ReturnType<typeof import('../runtime/worldMemoryIngestBridge')['getWorldMemoryDeliveryStatus']>>;

/** Status reads are local, event-owned and coalesced; no polling or replay. */
export function useMemoryDeliveryStatus(){
  const [status,setStatus]=useState<Status|null>(null);
  useEffect(()=>{
    let retired=false,generation=0,timer:ReturnType<typeof setTimeout>|undefined;
    const refresh=async()=>{
      const owner=++generation;
      try{
        const bridge=await import('../runtime/worldMemoryIngestBridge');
        const current=await bridge.getWorldMemoryDeliveryStatus();
        if(!retired&&owner===generation)setStatus(current);
      }catch{
        if(!retired&&owner===generation)setStatus({persisted:0,bytes:0,recoverable:0,rejectedCaptures:0,failureCounts:{},error:'Local delivery status is unavailable. Reload this view to retry.'});
      }
    };
    const changed=()=>{clearTimeout(timer);timer=setTimeout(()=>void refresh(),80);};
    void refresh();window.addEventListener('world-memory:delivery',changed);window.addEventListener('world-memory:dead-letter',changed);
    return()=>{retired=true;generation++;clearTimeout(timer);window.removeEventListener('world-memory:delivery',changed);window.removeEventListener('world-memory:dead-letter',changed);};
  },[]);
  return status;
}
