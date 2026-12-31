import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { MaritimePort, MaritimeSnapshot } from '../../contracts/maritime';
import type { SingaporeMaritimeSnapshot } from '../../contracts/singapore';
import type { MapActivity } from '../../contracts/worldActivity';
import { Bars, change, count, GoToPlace, type Actions } from './ActivityCommon';

// Camera framing only. The reporting-port series is never treated as a position fix.
const areas: Record<string,[number,number,string]> = {
  NL_0NLRTM:[51.94,4.34,'Rotterdam'], BE_0BE003:[51.33,4.28,'Antwerp-Bruges'],
  DE_1DEHAM:[53.53,9.94,'Hamburg'], EL_0GRPIR:[37.94,23.63,'Piraeus'],
  ES_2ESBCN:[41.35,2.15,'Barcelona'], FI_0FIHEL:[60.17,24.97,'Helsinki'],
};
function Breakdown({items}: {items:MaritimePort['periods'][number]['vesselClasses']}) {
  return items.length ? <details>
    <summary>Arrivals by vessel class</summary>
    {items.map(item => <div className="ma-measure" key={item.code}>
      <span>{item.label}</span><b>{count(item.observation.value)} {item.observation.status}</b>
    </div>)}
  </details> : <small>Class counts unavailable for this period.</small>;
}

type Period = {name:string; value:number|null; detail?:string|null};
function Series({series, label}: {series:Period[];label:string}) {
  return <details><summary>{label}</summary>
    {series.map(({name,value,detail}) => <div className="ma-measure" key={name}>
      <span>{name}</span><b>{count(value)} {detail}</b>
    </div>)}
  </details>;
}

export function EuropeanPorts({data, actions}: {data:MaritimeSnapshot; actions:Actions}) {
  const [selected, setPort] = useState('');
  const ports = data.ports;
  return <>
    <div className="ma-hero"><span>Eurostat · Quarterly</span>
      <h4>Vessel arrivals</h4><small>Latest reporting quarter for each port</small>
    </div>
    <div className="ma-list">
      {ports.map(port => {
        const periods = [...port.periods].sort((a,b) => b.quarter.localeCompare(a.quarter));
        const current = periods.find(q => q.quarter === port.latestQuarter);
        const expanded = selected === port.id;
        const area = areas[port.sourceCode];
        const name = area?.[2] || port.name;
        const values = periods.map(p => p.arrivals.value).reverse();
        return <div className="ma-section" key={port.id}>
          <button className="ma-row ma-route" aria-expanded={expanded} onClick={() => setPort(expanded ? '' : port.id)}>
            <span><b>{name}</b><small>{current?.quarter ?? 'No quarter reported'}</small></span>
            {values.length > 0 ? <Bars values={values} label={name + ' · ' + values.map(count).join(', ')}/> : <span/>}
            <b>{count(current?.arrivals.value)}</b>
            <ChevronDown size={13}/>
          </button>
          {expanded && <div className="ma-detail">
            <p>{port.name} · {port.sourceCode}</p>
            {current?.arrivals.status && <small>Source flag · {current.arrivals.status}</small>}
            {port.yearOverYear?.percent != null && <p>{change(port.yearOverYear.percent)} vs {port.yearOverYear.priorQuarter}</p>}
            {current && <Breakdown items={current.vesselClasses}/>}
            {periods.length > 0 && <Series label="Quarterly totals" series={periods.map(p=>({name:p.quarter,value:p.arrivals.value,detail:p.arrivals.status}))}/>}
            {area && <GoToPlace actions={actions} place={{label:name, lat:area[0], lng:area[1], range:90_000}}/>}
          </div>}
        </div>;
      })}
      {!ports.length && <p>No port counts were reported.</p>}
      {data.unreturnedPortCodes.length > 0 && <p>Not reported · {data.unreturnedPortCodes.join(', ')}</p>}
      <small>Bars use each port’s own scale. A slash means missing data. Arrivals do not measure waiting times.</small>
    </div>
  </>;
}

export function SingaporePort({data, actions}: {data:SingaporeMaritimeSnapshot; actions:Actions}) {
  const total = data.total, breakdown = data.breakdown;
  const list = [...total.periods].sort((a,b) => b.month.localeCompare(a.month));
  const current = list.find(m => m.month === total.latestMonth);
  const parts = breakdown.periods.find(m => m.month === breakdown.latestMonth);
  return <>
    <div className="ma-hero">
      <span>Singapore · Monthly arrivals above 75 GT</span>
      <h4><strong>{count(current?.arrivals.value)}</strong> {current?.month}</h4>
      {current?.preliminary && <small>Preliminary figure</small>}
      {total.yearOverYear?.percent != null && <small>{change(total.yearOverYear.percent)} vs {total.yearOverYear.priorMonth}</small>}
      {list.length > 0 && <Bars values={list.map(p => p.arrivals.value).reverse()} label="Monthly arrivals, oldest first. Exact values in monthly totals."/>}
    </div>
    <div className="ma-list">
      {total.source.state === 'unavailable' ? <p>Monthly totals unavailable.</p> :
        <Series label="Monthly totals" series={list.map(p=>({name:p.month,value:p.arrivals.value,detail:p.preliminary ? 'preliminary' : p.arrivals.status}))}/>}
      {parts && <>
        <p>Vessel classes · {parts.month}{parts.preliminary && ' · Preliminary'}{parts.coverage === 'partial' && ' · Partial'}</p>
        <Breakdown items={parts.vesselClasses}/>
      </>}
      {!parts && <p>Class counts unavailable.</p>}
      <small>Totals and vessel classes come from separate MPA datasets. A missing month has no reported total.</small>
      {[total,breakdown].map(series => <div className="ma-source" key={series.source.id}>
        <a href={series.source.url} target="_blank" rel="noopener noreferrer">{series.source.name} ↗</a>
        {series.source.notice && <small>{series.source.notice}</small>}
      </div>)}
      <GoToPlace actions={actions} place={{label:'Singapore',lat:1.28,lng:103.83,range:100_000}}/>
    </div>
  </>;
}

const periods = ['2020','2021','2022','2023','2024','1H 2025'];
type Passages = Extract<MapActivity,{kind:'passages'}>['data'];
export function OilRoutes({routes, actions}: {routes:Passages; actions:Actions}) {
  const [selected, setRoute] = useState('');
  const max = Math.max(...routes.flatMap(r=>r.flows));
  return <>
    <div className="ma-hero">
      <span>Historical · EIA estimates</span>
      <h4>Oil in transit</h4>
      <small>Million barrels per day · First half of 2025</small>
    </div>
    <div className="ma-list">
      {routes.map(route => {
        const expanded = selected === route.name;
        return <div className="ma-section" key={route.name}>
          <button className="ma-row ma-route" aria-expanded={expanded} onClick={() => setRoute(expanded?'':route.name)}>
            <b>{route.name}</b>
            <Bars values={route.flows} max={max} label={periods.map((t,i)=>t+' · '+route.flows[i].toFixed(1)).join(', ')}/>
            <b>{route.flows[5].toFixed(1)}</b>
            <ChevronDown size={13}/>
          </button>
          {expanded && <div className="ma-detail">
            {periods.map((label,i)=><div className="ma-measure" key={label}><span>{label}</span><b>{route.flows[i].toFixed(1)}</b></div>)}
            {route.note && <p>{route.note}</p>}
            <GoToPlace actions={actions} place={{label:route.name,lat:route.lat,lng:route.lng,range:route.areaKm*1000}}/>
          </div>}
        </div>;
      })}
      <small>Annual estimates for 2020–24, then the first half of 2025. A shipment can pass through several routes.</small>
    </div>
  </>;
}
