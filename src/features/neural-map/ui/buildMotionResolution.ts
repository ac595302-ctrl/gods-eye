/** Input owns motion quality. OrbitControls can emit change events long after
 * pointer release (damping/resize); those must not restart a blur timer. */
export function buildMotionResolution(options:{density:number;eligible():boolean;apply(scale:number):void;delay?:number}) {
  let interacting=false, reduced=false, timer:ReturnType<typeof setTimeout>|undefined;
  const clear=()=>{if(timer!==undefined){clearTimeout(timer);timer=undefined;}};
  const restore=()=>{clear();if(reduced){reduced=false;options.apply(1);}};
  return {
    start(){interacting=true;clear();},
    change(){
      if(!interacting||reduced||options.density<1.25||!options.eligible())return;
      reduced=true;options.apply(1/options.density);
    },
    end(){interacting=false;clear();if(reduced)timer=setTimeout(restore,options.delay??220);},
    dispose(){interacting=false;restore();},
  };
}
