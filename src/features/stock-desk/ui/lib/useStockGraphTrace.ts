import {useOwnerWindow} from '../../../../platform/windows/ownerWindow';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../../../../store/useAppStore';
import { readStockEditionPin, stockChartWindow, stockTraceRequest, type StockTraceResult } from '../../../../shared/deskTrace';
import { retainMarketReadNow } from './retainMarketReads';
import type { ChartState } from './chartState';
import type { StockMemoryReceipt } from './useStockMemory';

const blockedText = (reason: string) => reason==='access' ? 'This saved observation has no current Neural Map display grant.'
  : reason==='unretained' ? 'The exact selected price series is unavailable in Memory.'
    : reason==='stale' ? 'This saved observation changed. Select its current edition again.'
      : 'The selected observation could not be verified.';

export function useStockGraphTrace(receipt:StockMemoryReceipt|undefined, focus:string, chartRead:ChartState['sourceRead'], includeChart:boolean) {
  const openWindow=useAppStore(state=>state.openWindow);
  const privacy=useAppStore(state=>state.privacyBlur);
  const pin=readStockEditionPin(receipt);
  const ownerWindow=useOwnerWindow();
  const signature=JSON.stringify([pin,focus,includeChart,chartRead?.window,privacy,receipt?.current,receipt?.deskDisplay]);
  const key=useMemo(()=>({signature,chartRead}),[signature,chartRead]);
  const live=useRef(key);live.current=key;
  const work=useRef<AbortController|null>(null);
  const [state,setState]=useState<{key:typeof key;busy:boolean;status:string}|null>(null);
  useEffect(()=>{
    function retire(){
      const task=work.current;
      work.current=null;task?.abort();
      if(task&&live.current===key)setState(null);
    }
    const unsubscribe=useAppStore.subscribe((next,previous)=>{
      if(next.activeWindowId!==previous.activeWindowId||next.privacyBlur!==previous.privacyBlur)retire();
    });
    ownerWindow.addEventListener('blur',retire);
    ownerWindow.addEventListener('pagehide',retire);
    ownerWindow.document.addEventListener('visibilitychange',retire);
    return ()=>{
      unsubscribe();ownerWindow.removeEventListener('blur',retire);
      ownerWindow.removeEventListener('pagehide',retire);
      ownerWindow.document.removeEventListener('visibilitychange',retire);
      work.current?.abort();work.current=null;
    };
  },[key,ownerWindow]);
  const current=state?.key===key?state:null;
  const valid=!!pin && receipt?.current!==false && receipt?.deskDisplay!==false && !!receipt?.instruments.some(item=>item.symbol===focus) && !privacy;
  const chartWindow=stockChartWindow.safeParse(chartRead?.window);
  const canChart=!includeChart || (!!chartRead && chartWindow.success && chartWindow.data.symbol===focus);
  const disabled=!valid || !canChart || !!current?.busy;
  const status=current?.status || (receipt?.deskDisplay===false?'This record is available in Memory only.':receipt&&!pin?'This saved edition lacks an exact receipt. Reopen the Stock Desk view to capture it again.'
    : !valid?'Wait for the current selected view to be saved in Memory.'
    : !canChart?'Wait for the selected chart, or turn off Chart to open the workspace alone.':'');
  const open=async()=>{
    if(disabled||!pin||work.current)return;
    const origin=useAppStore.getState().activeWindowId;
    const sourceWindow=useAppStore.getState().windows.find(window=>window.id===origin&&window.type==='alco');
    const owner=new AbortController();work.current=owner;
    const stillCurrent=()=>!owner.signal.aborted&&live.current===key&&work.current===owner&&!ownerWindow.document.hidden
      &&useAppStore.getState().activeWindowId===origin;
    setState({key,busy:true,status:'Checking saved view and selected evidence…'});
    try{
      let chart;
      if(includeChart && chartRead && chartWindow.success){
        // Keep the exact already-painted response via the existing local retention
        // owner after an explicit click. Never request the provider again.
        const retained=await retainMarketReadNow(chartRead.endpoint,chartRead.data,owner.signal);
        const edition=readStockEditionPin(retained);
        if(!edition)throw Error('The exact price series has no current Memory receipt.');
        chart={edition,window:chartWindow.data};
      }
      if(!stillCurrent())return;
      const request=stockTraceRequest.parse({kind:'stock-section',version:2,purpose:'display',origin:'stock-desk',
        destination:'neural-map',stage:'prepare',focusSymbol:focus,workspace:pin,...(chart?{chart}:{})});
      const response=await fetch('/api/world-memory/handoff',{method:'POST',headers:{'Content-Type':'application/json'},
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([owner.signal,AbortSignal.timeout(15000)]),
        body:JSON.stringify(request)});
      const result=await response.json() as StockTraceResult;
      if(!stillCurrent())return;
      if(result.ok===false)throw Error(blockedText(result.reason));
      if(!response.ok||!result.projection||!Number.isFinite(result.projection.expiresAt)||result.projection.expiresAt<=Date.now())throw Error('The selected observation is unavailable.');
      const launch=stockTraceRequest.parse({...request,stage:'verify',proofDigest:result.projection.proofDigest});
      setState({key,busy:false,status:''});
      openWindow('neural-map','Neural Map · Stock Desk',{stockGraphSelection:launch,
        ...(sourceWindow?{returnTo:{windowId:sourceWindow.id,appType:sourceWindow.type,title:sourceWindow.title}}:{})},{width:1160,height:760});
    }catch(error){
      if(stillCurrent())setState({key,busy:false,status:error instanceof Error?error.message:'The selected observation is unavailable.'});
    }finally{if(work.current===owner)work.current=null;}
  };
  return {disabled,status,open};
}
