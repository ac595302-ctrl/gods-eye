import React,{useState} from 'react';
import {Activity,Globe,Check,LoaderCircle,CircleAlert,OctagonX} from 'lucide-react';
import type {ResearchTrace} from '../../../../shared/externalResearch';
import {collapseSteps,stepLabel} from './runCardModel';
import ProgramReceipt from './ProgramReceipt';

/** What a step used, in plain words. A tool without an entry shows its own name. */
const TOOL_NAMES:Record<string,string>={codex_web_search:'Native web',research_plugin:'Connected tool',map_context:'Map records',feed_search:'News search',live_search:'Live search',live_map:'Live map',feed_read:'News article',run_program:'Program',market_bars:'Price history',market_history:'Price history',market_read:'Quote',market_fundamentals:'Filings and statements'};
const toolName=(tool:string)=>TOOL_NAMES[tool]||tool.replaceAll('_',' ');

/** Receipt-only activity. It does not embed remote pages or claim desktop control. */
export default function ResearchActivity({traces}:{traces:ResearchTrace[]}) {
  const [selected,setSelected]=useState('');
  if(!traces.length)return <p className="research-activity-empty">No tool activity has been received for this turn.</p>;
  const displayed=collapseSteps(traces).slice(-64),active=displayed.find(trace=>trace.id===selected)||displayed.at(-1)!;
  const native=displayed.some(trace=>trace.tool==='codex_web_search');
  return <section className="research-traces research-receipt-activity" aria-label="Research tool activity">
    <h4><Activity size={13}/>Steps</h4>
    {native&&<p className="research-activity-scope"><Globe size={12}/>Native web search and page reads. No interactive browser capture is connected.</p>}
    <ul>{displayed.map(trace=><li key={trace.id} data-state={trace.state}>
      <button type="button" className="research-activity-row" aria-pressed={active.id===trace.id} onClick={()=>setSelected(trace.id)}>
        <span className="research-trace-state" aria-label={trace.state}>{trace.state==='running'?<LoaderCircle size={12} className="research-spin"/>:trace.state==='completed'?<Check size={12}/>:trace.state==='failed'?<CircleAlert size={12}/>:<OctagonX size={12}/>}</span>
        <span><strong>{toolName(trace.tool)}</strong><small>{stepLabel(trace)}</small></span>
        <small>{trace.state}</small>
      </button>
    </li>)}</ul>
    <div className="research-activity-inspector"><strong>{toolName(active.tool)} · {active.state}</strong><p>{active.summary}</p>{active.error&&<p className="research-trace-error">{active.error}</p>}{typeof active.itemCount==='number'&&<small>{active.itemCount} returned items · not an evidence grade</small>}{active.program&&<ProgramReceipt program={active.program}/>}</div>
  </section>;
}
