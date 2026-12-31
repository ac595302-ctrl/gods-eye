import React from 'react';
import {createPortal} from 'react-dom';
import {X,Target} from 'lucide-react';
import {useOwnerBody} from '../../../../platform/windows/ownerWindow';
/** Saved legacy plans are inspectable without rerunning the retired backtest or writing derived Memory. */
export function StrategyModal({isOpen,onClose,strategy,onTest}:{isOpen:boolean;onClose():void;strategy:any;onTest?():void}){
  const ownerBody=useOwnerBody();
  if(!isOpen||!strategy)return null;
  // On the page body, like the settings dialog: inside the desk's size container a fixed dialog is cut to the desk.
  return createPortal(<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5" role="dialog" aria-modal="true" aria-label="Saved strategy plan"><section className="stock-workbench stock-legacy-plan"><header><div><Target size={18}/><h2>{strategy.title||strategy.name||'Saved strategy'}</h2></div><button aria-label="Close saved strategy" onClick={onClose}><X size={16}/></button></header><p>Original saved plan. Its historical scores have not been validated by Strategy Lab.</p><p>{strategy.description||strategy.rationale||''}</p>{Array.isArray(strategy.suggestedAssets)&&<div className="stock-table-wrap"><table><thead><tr><th>Asset</th><th>Proposed type</th><th>Proposed weight</th></tr></thead><tbody>{strategy.suggestedAssets.slice(0,24).map((asset:any,index:number)=><tr key={index}><td>{String(asset.symbol||'Unknown')}</td><td>{String(asset.type||'Unspecified')}</td><td>{Number.isFinite(asset.weight)?asset.weight+'%':'Unspecified'}</td></tr>)}</tbody></table></div>}<details><summary>Original plan and annotations</summary><pre>{JSON.stringify(strategy,null,2).slice(0,60000)}</pre></details>{onTest&&<button onClick={onTest}>Open assets in Strategy Lab</button>}</section></div>,ownerBody);
}
