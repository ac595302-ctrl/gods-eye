import {X} from 'lucide-react';
import {useMemo} from 'react';
import {searchHistoryAgo,searchHistoryEntries,useSearchHistory} from '../../../unified-memory/searchHistory/searchHistory';
import type {ToolId} from '../../contracts/investigate';
import {forgetRecent,openRecent,recentLookups,useInvestigations,type RecentLookup} from './session';
import {INVESTIGATE_TOOLS} from './tools';

/** Recent look-ups, one press away: a result of this visit or a saved one opens as it was; another is looked up again. */
export default function Recent({tool,openId,limit=5,onOpen}:{tool?:ToolId;openId?:string;limit?:number;onOpen?(item:RecentLookup):void}){
 const runs=useInvestigations(state=>state.runs),history=useSearchHistory();
 // What is open stands in the field and in the answer, so it is not listed again.
 const items=useMemo(()=>recentLookups(runs,searchHistoryEntries('tactical-tools',history),tool).filter(item=>!openId||item.runId!==openId).slice(0,limit),[runs,history,tool,limit,openId]);
 if(!items.length)return null;
 return <div className="inv-recent" role="group" aria-label="Recent look-ups"><span>Recent</span>{items.map(item=>{const own=INVESTIGATE_TOOLS.find(entry=>entry.id===item.tool)!;
  return <span key={item.key}>
   <button type="button" title={`${own.name} · ${searchHistoryAgo(item.at)}${item.runId||item.savedId?'':' · looks it up again'}`} onClick={()=>{void openRecent(item);onOpen?.(item);}}>{item.label}</button>
   <button type="button" aria-label={`Remove ${item.label}`} onClick={()=>forgetRecent(item)}><X size={12}/></button></span>;})}</div>;
}
