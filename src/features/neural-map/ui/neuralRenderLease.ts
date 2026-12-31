/** A settled detailed graph needs frames for interaction, not a permanent loop.
 * The graph engine owns settling; this owner only leases rendering time. */
export function createNeuralRenderLease(pause:()=>void,resume:()=>void,allowed:()=>boolean){
  let timer:ReturnType<typeof setTimeout>|undefined,disposed=false,running=true,awake=true;
  const sleep=()=>{if(!disposed&&awake){awake=false;pause();}};
  const wake=(milliseconds=500)=>{
    if(disposed)return;
    clearTimeout(timer);
    if(!allowed()){sleep();return;}
    // ForceGraph's resume renders synchronously. Controls/engine callbacks
    // can wake this lease in that first frame, before resume returns.
    if(!awake){awake=true;resume();}
    if(disposed||!awake)return;
    clearTimeout(timer);
    if(!running)timer=setTimeout(sleep,Math.max(150,Math.min(10000,Number.isFinite(milliseconds)?milliseconds:500)));
  };
  return{
    wake,
    start(){running=true;wake();},
    settle(){running=false;wake();},
    /** Pauses even when this lease already sleeps: the graph engine asks for its next frame at the end of the present one, so a
     * pause from inside a frame (a camera change while the view goes out of sight) does not stop it (22 Dec 2026). */
    suspend(){clearTimeout(timer);if(!disposed){awake=false;pause();}},
    dispose(){disposed=true;clearTimeout(timer);},
  };
}
