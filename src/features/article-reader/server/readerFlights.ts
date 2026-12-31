import { abortable } from '../../../utils/abortable';
type Flight<T>={controller:AbortController;promise:Promise<T>;consumers:number;settled:boolean};
/** A subscriber cancellation cannot abort another caller's shared extraction. */
export class ReaderFlights {
 private readonly entries=new Map<string,Flight<unknown>>();
 get size(){return this.entries.size;}
 clear(){for(const flight of this.entries.values())flight.controller.abort(new DOMException('Reader owner retired.','AbortError'));this.entries.clear();}
 run<T>(key:string,load:(signal:AbortSignal)=>Promise<T>,signal?:AbortSignal):Promise<T>{
  if(!key)return Promise.reject(Error('Reader cache key is required'));
  if(signal?.aborted)return Promise.reject(signal.reason);
  let flight=this.entries.get(key) as Flight<T>|undefined;
  if(!flight||flight.controller.signal.aborted){
   const controller=new AbortController();
   const owner:Flight<T>={controller,consumers:0,settled:false,promise:abortable(Promise.resolve().then(()=>{controller.signal.throwIfAborted();return load(controller.signal);}),controller.signal).then(value=>{controller.signal.throwIfAborted();return value;}).finally(()=>{owner.settled=true;if(this.entries.get(key)===owner)this.entries.delete(key);})};
   this.entries.set(key,owner);flight=owner;
  }
  const owner=flight;owner.consumers++;
  return new Promise<T>((resolve,reject)=>{
   let released=false;
   const release=()=>{if(released)return;released=true;signal?.removeEventListener('abort',abort);owner.consumers--;if(!owner.consumers&&!owner.settled){if(this.entries.get(key)===owner)this.entries.delete(key);owner.controller.abort(new DOMException('All reader consumers disconnected.','AbortError'));}};
   const abort=()=>{release();reject(signal?.reason);};signal?.addEventListener('abort',abort,{once:true});
   owner.promise.then(value=>{release();resolve(value);},error=>{release();reject(error);});
  });
 }
}
