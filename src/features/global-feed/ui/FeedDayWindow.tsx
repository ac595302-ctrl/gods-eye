import React from 'react';
import {DAY_WINDOW_STOPS,DEFAULT_DAY_WINDOW,dayWindowLabel,normalizeDayWindow,type DayWindow} from '../../../shared/newsDays';

const STORAGE_KEY='global-feed-day-window';
/** Set once the two-day default (26 Nov 2026) has applied; a "Today" stored before then was the old default's value. */
const TWO_DAY_DEFAULT_KEY='global-feed-day-window-two-day-default';

/** Per-viewer preference only: a remembered window, never research data. */
export function useFeedDayWindow(){
  const [days,setDays]=React.useState<DayWindow>(()=>{
    try{
      const stored=window.localStorage.getItem(STORAGE_KEY),moved=window.localStorage.getItem(TWO_DAY_DEFAULT_KEY)!==null;
      if(!moved){window.localStorage.setItem(TWO_DAY_DEFAULT_KEY,'1');if(stored==='1'){window.localStorage.removeItem(STORAGE_KEY);return DEFAULT_DAY_WINDOW;}}
      return stored===null?DEFAULT_DAY_WINDOW:normalizeDayWindow(stored==='any'?null:stored);
    }catch{return DEFAULT_DAY_WINDOW;}
  });
  const choose=React.useCallback((next:DayWindow)=>{
    setDays(next);
    try{window.localStorage.setItem(STORAGE_KEY,next===null?'any':String(next));window.localStorage.setItem(TWO_DAY_DEFAULT_KEY,'1');}catch{/* the choice still applies to this view */}
  },[]);
  return [days,choose] as const;
}

/** Stepped "Published" slider: Today, Today and yesterday … Last 30 days … Any date. */
export function FeedDayWindow({days,onChange,disabledReason}:{days:DayWindow;onChange:(days:DayWindow)=>void;disabledReason?:string}){
  const index=Math.max(0,DAY_WINDOW_STOPS.findIndex(stop=>stop.days===days));
  const label=disabledReason?'Any date':dayWindowLabel(days);
  return (
    <label className="feed-day-window" title={disabledReason||'Show articles published within this window, in calendar days of your time zone. Older articles stay saved.'}>
      <span className="feed-day-window-name">Published</span>
      <input type="range" min={0} max={DAY_WINDOW_STOPS.length-1} step={1} value={disabledReason?DAY_WINDOW_STOPS.length-1:index} disabled={Boolean(disabledReason)}
        aria-label="Published within" aria-valuetext={label}
        style={{'--feed-day-fill':`${(disabledReason?1:index/(DAY_WINDOW_STOPS.length-1))*100}%`} as React.CSSProperties}
        onChange={event=>onChange(DAY_WINDOW_STOPS[Number(event.target.value)]?.days??null)}/>
      <span className="feed-day-window-value" aria-hidden="true">{label}</span>
    </label>
  );
}
