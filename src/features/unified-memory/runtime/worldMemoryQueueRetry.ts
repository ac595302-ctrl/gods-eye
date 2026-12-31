import type {WorldMemoryIngestRequest} from '../../../types/worldMemory';

/** Live packets arrived after the failed batch was removed for delivery.
 * Their same-source versions take precedence over an older failed attempt. */
export function mergeWorldMemoryRetries(live:WorldMemoryIngestRequest[],failed:WorldMemoryIngestRequest[],capacity:number){
 const ids=new Set(live.flatMap(packet=>packet.id?[packet.id]:[]));
 const retry=failed.filter(packet=>!packet.id||!ids.has(packet.id));
 const available=Math.max(0,capacity-live.length);
 return {queue:[...live,...retry.slice(0,available)],deferred:retry.slice(available)};
}
