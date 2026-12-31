import {createGraphTransferAuthority} from '../../memory/server/graphTransferAuthority';
import {graphHandoffVerification,type ResolvedGraphHandoff} from '../../../shared/graphHandoff';
import {graphTarget,resolveGraphTransferRead} from '../../memory/server/graphTransferRead';
import {GraphRefusal,requireGraphInput} from '../../memory/server/graphSelectionProof';
import type {IntelRuntimeStore} from '../../memory/server/intelRuntimeStore';
import {runSheetFileWorker} from '../../sheets/server/sheetFileWorker';
import {graphExtensions} from '../../../shared/desktopGraphExport';
import {publishGraphFile,type NativeDestination} from './publishGraphFile';

const channel='graph-local-file';
type Message={type:string;id:string;op:'prepare'|'save'|'publish'|'cancel'|'accept'|'read';body?:string;receipt?:string;destination?:NativeDestination};
type Port={postMessage(value:unknown):void;on(event:'message',fn:(event:{data:Message})=>void):void};
type Pending={cancel:()=>void;save:(message:Message)=>void;publish?:()=>void;read?:()=>void};
const blocked=(reason:string)=>({state:'blocked',reason});
function denied(error:unknown){
  const status=error instanceof GraphRefusal?error.status:0;
  return blocked(status===403?'policy':status===409?'stale':status===422?'limit':'failed');
}

// Private Electron utility-process parent channel only. No corresponding
// web route, connector, raw upload or arbitrary path API.
export function installGraphWriter(store:IntelRuntimeStore,enabled:boolean,
  port=(process as unknown as {parentPort?:Port}).parentPort){
  if(!port)return;
  const jobs=new Map<string,Pending>();
  function prepare(id:string,body:string){
    const send=(op:string,payload:Record<string,unknown>={})=>port!.postMessage({type:channel,id,op,...payload});
    const result=(result:unknown)=>send('result',{result});
    if(!enabled||jobs.size>=4||typeof body!=='string'||body.length>262144)return result(blocked('unavailable'));
    let input:{selection:unknown;target:unknown};
    try{input=JSON.parse(body);}catch{return result(blocked('integrity'));}
    const parsed=graphTarget.safeParse(input?.target);
    if(parsed.success&&parsed.data.kind==='operator'){
      const target=parsed.data,owner=Symbol(),controller=new AbortController(),signal=controller.signal;
      let approved='',receipt='',selection:ResolvedGraphHandoff|undefined,expires=Date.now()+45_000,reads=0;
      const authority=createGraphTransferAuthority(store,{
        confirm:async p=>!!approved&&p.receipt===approved&&p.target.kind==='operator'&&p.target.consumer===target.consumer,
        display:graph=>{selection=graph;return true;},save:()=>false,render:async()=>{throw new GraphRefusal(403);},
      });
      function end(reason='stale'){
        if(signal.aborted)return;
        controller.abort();authority.close(owner);clearTimeout(timer);jobs.delete(id);result(blocked(reason));
      }
      let timer=setTimeout(end,45000);
      function fail(error:unknown){end(denied(error).reason);}
      jobs.set(id,{cancel:end,save:message=>{
        if(message.op!=='accept'||!receipt||approved||message.receipt!==receipt)return end();
        approved=receipt;
        void authority.deliver(owner,receipt,target,signal).then(ok=>{
          if(signal.aborted)return;
          if(!ok||!selection||Date.now()>=expires)return end();
          // The renderer receives only a verifier until the actual recipient mounts.
          send('session',{verifier:graphHandoffVerification(selection),policy:selection.policyFingerprint});
        }).catch(fail);
      },read:()=>{
        if(!selection||++reads>16||Date.now()>=expires)return end();
        // Internal, bounded to 12 manual records and 20 assertions. The renderer
        // cannot nominate pins or replace the target during this lease.
        const checked=resolveGraphTransferRead(store,{selection:graphHandoffVerification(selection),target});
        if(checked.ok===false||Date.now()>=expires)return end();
        send('view',{graph:checked.selection});
      }});
      void authority.prepare(owner,input.selection,target,signal).then(preview=>{
        if(signal.aborted)return;
        receipt=preview.receipt;expires=preview.expiresAt;
        clearTimeout(timer);timer=setTimeout(end,Math.max(0,expires-Date.now()));
        send('ready',{preview});
      }).catch(fail);
      return;
    }
    if(!parsed.success||parsed.data.kind!=='export')return result(blocked('integrity'));
    const target=parsed.data,owner=Symbol(),controller=new AbortController(),signal=controller.signal;
    let receipt='',approved='',destination:NativeDestination|undefined,deadline:NodeJS.Timeout;
    const authority=createGraphTransferAuthority(store,{
      // Approval is an independent main-process message after the native
      // dialog. The renderer can request the chooser but cannot reply to it.
      confirm:async preview=>!!destination&&!!approved&&preview.receipt===approved&&preview.target.kind==='export'&&preview.target.format===target.format,
      display:()=>false,
      render:async(packet,format,abort)=>{
        const bytes=new TextEncoder().encode(JSON.stringify(packet));
        const file=await runSheetFileWorker({operation:'save-graph',bytes,format},abort);
        abort.throwIfAborted();
        return file.body;
      },
      save:(file,format,recheck)=>{
        requireGraphInput(destination&&format===target.format&&!signal.aborted);
        return publishGraphFile(destination,format,file,recheck,signal,async()=>{
          // Cover session loss while the file was queued, rendered or staged.
          await new Promise<void>((resolve,reject)=>{
            const stop=()=>reject(Error('Closed.'));
            signal.addEventListener('abort',stop,{once:true});
            job.publish=()=>{job.publish=undefined;signal.removeEventListener('abort',stop);resolve();};
            send('release');
          });
        });
      },
    });
    function cancel(){
      if(!jobs.delete(id))return;
      clearTimeout(deadline);
      controller.abort();
      authority.close(owner);
    }
    function finish(value:unknown){if(!signal.aborted){cancel();result(value);}}
    const job:Pending={cancel,save:message=>{
      if(!receipt||approved||message.receipt!==receipt||!message.destination)return finish(blocked('stale'));
      destination=message.destination;approved=receipt;
      void authority.deliver(owner,receipt,target,signal).then(saved=>
        finish(saved?{state:'completed',result:'file-saved'}:blocked('failed')),error=>finish(denied(error)));
    }};
    jobs.set(id,job);
    deadline=setTimeout(cancel,45000);
    void authority.prepare(owner,input.selection,target,signal).then(preview=>{
      if(signal.aborted)return;
      clearTimeout(deadline);deadline=setTimeout(cancel,Math.max(0,preview.expiresAt-Date.now()));
      receipt=preview.receipt;
      send('ready',{preview,extension:graphExtensions[target.format]});
    },error=>finish(denied(error)));
  }
  port.on('message',({data})=>{
    if(data?.type!==channel||typeof data.id!=='string'||!/^[a-f0-9-]{36}$/i.test(data.id))return;
    const job=jobs.get(data.id);
    if(data.op==='prepare'&&!job&&data.body)prepare(data.id,data.body);
    if(data.op==='save'||(data.op==='accept'&&job?.read))job?.save(data);
    if(data.op==='read')job?.read?.();
    if(data.op==='publish')job?.publish?.();
    if(data.op==='cancel')job?.cancel();
  });
  store.registerReadDisposer(()=>{for(const job of jobs.values())job.cancel();});
}
