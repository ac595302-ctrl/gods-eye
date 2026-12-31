/** One process-wide metadata budget, shared by all topics/pages and cancelled owners. */
export class NewsImageQueue {
  private active=0;
  private pending:Array<{start:()=>void;key:string}>=[];
  constructor(private readonly limit=6){}
  /** Promote a visible card's existing job; never start a duplicate or exceed concurrency. */
  prioritize(key:string){
    const index=this.pending.findIndex(item=>item.key===key);
    if(index>0)this.pending.unshift(...this.pending.splice(index,1));
  }
  async run<T>(work:()=>Promise<T>,signal:AbortSignal,key=''):Promise<T>{
    signal.throwIfAborted();
    await new Promise<void>((resolve,reject)=>{
      const start=()=>{signal.removeEventListener('abort',abort);this.active++;resolve();};
      const abort=()=>{this.pending=this.pending.filter(item=>item.start!==start);reject(signal.reason);};
      if(this.active<this.limit)start();
      else{this.pending.push({start,key});signal.addEventListener('abort',abort,{once:true});}
    });
    try{signal.throwIfAborted();return await work();}
    finally{this.active--;this.pending.shift()?.start();}
  }
}
