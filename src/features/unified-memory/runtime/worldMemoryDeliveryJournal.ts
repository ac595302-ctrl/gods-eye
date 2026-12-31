import type {WorldMemoryIngestRequest} from '../../../types/worldMemory';

export const MEMORY_JOURNAL_LIMITS={items:1_000,bytes:32*1024*1024,packetBytes:2*1024*1024};
type Budget={items:number;bytes:number};
type Row={id:string;token:string;updatedAt:number;bytes:number;state:'pending'|'recovery';failureCode?:string;iv:Uint8Array;payload:ArrayBuffer};
export type JournalEntry<T>={id:string;token:string;packet:T;state:'pending'|'recovery';failureCode?:string};
export type JournalDelivery=JournalEntry<WorldMemoryIngestRequest>;
export class MemoryJournalError extends Error {
  constructor(readonly code:'unavailable'|'capacity'|'packet-size'|'unreadable',message:string){super(message);this.name='MemoryJournalError';}
}

/** A local delivery journal, never a second semantic memory. Payloads stay
 * encrypted under an origin/profile-local, nonextractable WebCrypto key.
 * This protects against plaintext browsing of the journal, not a compromised
 * app origin or profile theft. Canonical policy/grants remain server-owned.
 * The payload type is a pending write to the canonical stream; each journal
 * (its own database name) validates what it replays. */
export class EncryptedDeliveryJournal<T extends {id?:string}> {
  private opening?:Promise<IDBDatabase>;
  private key?:Promise<CryptoKey>;
  private stageChain:Promise<void>=Promise.resolve();
  private stagedItems=0;
  private stagedBytes=0;
  constructor(private readonly name:string,private readonly limits:typeof MEMORY_JOURNAL_LIMITS,private readonly valid:(id:string,payload:T)=>boolean){}

  private open():Promise<IDBDatabase>{
    if(this.opening)return this.opening;
    this.opening=new Promise<IDBDatabase>((resolve,reject)=>{
      if(typeof indexedDB==='undefined'||!globalThis.crypto?.subtle){reject(new MemoryJournalError('unavailable','Local encrypted delivery storage is unavailable.'));return;}
      const request=indexedDB.open(this.name,1);let settled=false;
      const fail=()=>{if(settled)return;settled=true;clearTimeout(deadline);reject(new MemoryJournalError('unavailable','Local delivery storage could not be opened. Check free disk space and other app windows.'));};
      const deadline=setTimeout(fail,5_000);
      request.onupgradeneeded=()=>{
        const entries=request.result.createObjectStore('packets',{keyPath:'id'});
        entries.createIndex('updatedAt','updatedAt');
        entries.createIndex('failureCode','failureCode');
        request.result.createObjectStore('meta').put({items:0,bytes:0},'budget');
      };
      request.onerror=fail;request.onblocked=fail;
      request.onsuccess=()=>{
        const db=request.result;if(settled){db.close();return;}
        settled=true;clearTimeout(deadline);
        db.onversionchange=()=>{db.close();this.opening=undefined;this.key=undefined;};
        resolve(db);
      };
    }).catch(error=>{this.opening=undefined;throw error;});
    return this.opening;
  }

  private async encryptionKey():Promise<CryptoKey>{
    if(this.key)return this.key;
    this.key=(async()=>{
      const db=await this.open();
      const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      return new Promise<CryptoKey>((resolve,reject)=>{
        const tx=db.transaction('meta','readwrite'),meta=tx.objectStore('meta'),request=meta.get('key');let selected:CryptoKey;
        request.onsuccess=()=>{selected=request.result||candidate;if(!request.result)meta.put(candidate,'key');};
        tx.oncomplete=()=>resolve(selected);
        tx.onabort=tx.onerror=()=>reject(new MemoryJournalError('unavailable','The local delivery encryption key could not be retained.'));
      });
    })().catch(error=>{this.key=undefined;throw error;});
    return this.key;
  }

  private aad(id:string,token:string){return new TextEncoder().encode('memory-delivery-v1\n'+id+'\n'+token);}

  /** Row and byte-budget changes commit atomically; no eviction on pressure.
   * An old acknowledgement cannot remove a newer token for the same source. */
  private async change(id:string,update:(old:Row|undefined)=>Row|null|undefined):Promise<boolean>{
    const db=await this.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(['packets','meta'],'readwrite',{durability:'strict'}),entries=tx.objectStore('packets'),meta=tx.objectStore('meta');
      const before=entries.get(id),budgetRead=meta.get('budget');let ready=0,changed=false,failure:Error|undefined;
      const apply=()=>{
        if(++ready!==2)return;
        try{
          const old=before.result as Row|undefined,budget=budgetRead.result as Budget;
          if(!budget||!Number.isSafeInteger(budget.items)||!Number.isSafeInteger(budget.bytes))throw new MemoryJournalError('unreadable','Local delivery budget is unreadable; existing entries were preserved.');
          const next=update(old);if(next===undefined)return;
          const proposed={items:budget.items+(next?1:0)-(old?1:0),bytes:budget.bytes+(next?.bytes||0)-(old?.bytes||0)};
          if(proposed.items>this.limits.items||proposed.bytes>this.limits.bytes)throw new MemoryJournalError('capacity','Local delivery storage is full. Existing pending records were preserved. Retry recovery before capturing more.');
          if(proposed.items<0||proposed.bytes<0)throw new MemoryJournalError('unreadable','Local delivery accounting is inconsistent; existing entries were preserved.');
          if(next)entries.put(next);else entries.delete(id);
          meta.put(proposed,'budget');changed=true;
        }catch(error){failure=error instanceof Error?error:Error('Local delivery transaction failed.');tx.abort();}
      };
      before.onsuccess=apply;budgetRead.onsuccess=apply;
      tx.oncomplete=()=>resolve(changed);
      tx.onabort=tx.onerror=()=>reject(failure||new MemoryJournalError('unavailable','Local delivery could not be committed. Check free disk space.'));
    });
  }

  async stage(packet:T,token:string,onlyIfCurrent=false){
    if(!packet.id)throw new MemoryJournalError('unreadable','A stable source ID is required for local delivery.');
    const clear=new TextEncoder().encode(JSON.stringify(packet));
    if(clear.byteLength>this.limits.packetBytes)throw new MemoryJournalError('packet-size','This capture exceeds the local delivery size limit. It was not silently truncated.');
    if(this.stagedItems>=64||this.stagedBytes+clear.byteLength>this.limits.bytes)throw new MemoryJournalError('capacity','Local delivery staging is busy. Existing pending captures were preserved.');
    this.stagedItems++;this.stagedBytes+=clear.byteLength;
    const stage=this.stageChain.then(async()=>{
      const key=await this.encryptionKey(),iv=crypto.getRandomValues(new Uint8Array(12));
      const payload=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:this.aad(packet.id!,token)},key,clear);
      return this.change(packet.id!,old=>onlyIfCurrent&&old?.token!==token?undefined:
        {id:packet.id!,token,updatedAt:Date.now(),bytes:payload.byteLength+iv.byteLength,state:'pending',iv,payload});
    }).finally(()=>{this.stagedItems--;this.stagedBytes-=clear.byteLength;});
    this.stageChain=stage.then(()=>undefined,()=>undefined);return stage;
  }

  complete(id:string,token:string){return this.change(id,old=>old?.token===token?null:undefined);}
  async requireRecovery(id:string,token:string,failureCode='attempt-limit',failedPacket?:T){
    // Retain the actual failure inside the encrypted capture, never as plaintext
    // journal metadata. A late failure cannot replace a newer source capture.
    let encrypted:{iv:Uint8Array;payload:ArrayBuffer;bytes:number}|undefined;
    if(failedPacket){
      if(!this.valid(id,failedPacket))throw new MemoryJournalError('unreadable','The failed capture does not match its delivery identity.');
      const clear=new TextEncoder().encode(JSON.stringify(failedPacket));
      if(clear.byteLength>this.limits.packetBytes)throw new MemoryJournalError('packet-size','The failed capture is over the delivery limit; its original pending copy was preserved.');
      const key=await this.encryptionKey(),iv=crypto.getRandomValues(new Uint8Array(12));
      const payload=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:this.aad(id,token)},key,clear);
      encrypted={iv,payload,bytes:payload.byteLength+iv.byteLength};
    }
    return this.change(id,old=>old?.token===token?{...old,...encrypted,state:'recovery',failureCode:failureCode.slice(0,64),updatedAt:Date.now()}:undefined);
  }
  cancel(id:string){return this.change(id,old=>old?null:undefined);}

  async ownership(id:string):Promise<string|undefined>{
    const db=await this.open();return new Promise((resolve,reject)=>{
      const tx=db.transaction('packets','readonly'),request=tx.objectStore('packets').get(id);
      tx.oncomplete=()=>resolve(request.result?.token);
      tx.onabort=tx.onerror=()=>reject(new MemoryJournalError('unavailable','Local delivery ownership could not be read.'));
    });
  }
  async current(id:string,token:string){return await this.ownership(id)===token;}

  async status():Promise<Budget&{ids:string[];failureCounts:Record<string,number>}>{
    const db=await this.open();return new Promise((resolve,reject)=>{
      const tx=db.transaction(['packets','meta'],'readonly'),keys=tx.objectStore('packets').getAllKeys(),budget=tx.objectStore('meta').get('budget');
      const failures=tx.objectStore('packets').index('failureCode').openKeyCursor(),failureCounts:Record<string,number>={};
      failures.onsuccess=()=>{const cursor=failures.result;if(!cursor)return;const code=String(cursor.key);failureCounts[code]=(failureCounts[code]||0)+1;cursor.continue();};
      tx.oncomplete=()=>{
        if(!budget.result||!Number.isSafeInteger(budget.result.items)||!Number.isSafeInteger(budget.result.bytes)){reject(new MemoryJournalError('unreadable','Local delivery accounting could not be read. Existing records were preserved.'));return;}
        resolve({...budget.result,ids:keys.result.map(String),failureCounts});
      };
      tx.onabort=tx.onerror=()=>reject(new MemoryJournalError('unavailable','Local delivery status could not be read.'));
    });
  }

  /** Oldest first. `pendingOnly` skips rows already held for recovery so a
   * backlog of failed rows cannot starve automatic delivery of newer ones. */
  async recover(limit=20,pendingOnly=false,stagedBefore=Infinity):Promise<JournalEntry<T>[]>{
    const wanted=Math.max(1,Math.min(20,limit));
    const db=await this.open(),rows=await new Promise<Row[]>((resolve,reject)=>{
      const tx=db.transaction('packets','readonly'),cursor=tx.objectStore('packets').index('updatedAt').openCursor(),found:Row[]=[];
      cursor.onsuccess=()=>{const at=cursor.result;if(!at||found.length>=wanted)return;const row=at.value as Row;if((!pendingOnly||row.state==='pending')&&row.updatedAt<stagedBefore)found.push(row);at.continue();};
      tx.oncomplete=()=>resolve(found);
      tx.onabort=tx.onerror=()=>reject(new MemoryJournalError('unavailable','Local recovery records could not be read.'));
    });
    const key=await this.encryptionKey(),result:JournalEntry<T>[]=[];let unreadable=false;
    for(const row of rows){
      try{
        const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:this.aad(row.id,row.token)},key,row.payload);
        const packet=JSON.parse(new TextDecoder().decode(clear)) as T;
        if(!this.valid(row.id,packet))throw Error('Invalid capture');
        result.push({id:row.id,token:row.token,packet,state:row.state,...(row.failureCode?{failureCode:row.failureCode}:{})});
      }catch{
        unreadable=true;
        // Preserve corrupt ciphertext, move it behind other pending work and
        // expose its reason. One unreadable row must not block healthy rows.
        await this.requireRecovery(row.id,row.token,'local-unreadable');
      }
    }
    if(unreadable&&!result.length)throw new MemoryJournalError('unreadable','A local recovery record could not be decrypted or validated. It was preserved; restore this app profile from a verified backup or repeat the original source action.');
    return result;
  }

  async close(){const db=await this.opening?.catch(()=>undefined);db?.close();this.opening=undefined;this.key=undefined;}
}

export class WorldMemoryDeliveryJournal extends EncryptedDeliveryJournal<WorldMemoryIngestRequest> {
  constructor(name='gods-eye-memory-delivery-v1',limits=MEMORY_JOURNAL_LIMITS){
    super(name,limits,(id,packet)=>packet.id===id&&typeof packet.text==='string'&&Boolean(packet.sourceApp));
  }
}
