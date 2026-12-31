import {useLayoutEffect,useRef} from 'react';

/** Align with the current wrapped map bar without monitoring the camera. */
export function useTemporaryPanel(floating=true){
  const panel=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    if(!floating)return;
    const element=panel.current;
    const main=element?.closest('main');
    const bar=main?.querySelector<HTMLElement>('.world-map-bar');
    if(!element||!main||!bar)return;
    const align=()=>{
      const box=main.getBoundingClientRect();
      if(!box.height||!main.offsetHeight)return;
      const scale=main.offsetHeight/box.height;
      const top=Math.ceil((bar.getBoundingClientRect().bottom-box.top)*scale)+12;
      element.style.setProperty('--graph-panel-top',Math.max(12,top)+'px');
    };
    align();
    const observer=new ResizeObserver(align);
    observer.observe(main);
    observer.observe(bar);
    return ()=>observer.disconnect();
  },[floating]);
  return panel;
}
