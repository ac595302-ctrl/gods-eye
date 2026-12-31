import { useState } from 'react';
import { ArrowUpRight, Boxes, Search } from 'lucide-react';
import { cityItem, projectUrl, type ModelCity } from '../../runtime/cityModels';
import type { InsightItem } from '../../runtime/layerInsights';
import './cityModels.css';

export function CityFinder({cities,onItem}:{cities:ModelCity[];onItem?:(layer:string,item:InsightItem)=>void}) {
  const [query,setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const found = term ? cities.filter(c => (c.city+' '+c.country+' '+c.projects.map(p=>p.name).join(' ')).toLowerCase().includes(term)) : [];
  return <div className="map-model-search">
    <label><Search size={14}/><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a city or model" aria-label="Find a city or model"/></label>
    {term && <small>{found.length} matching {found.length===1?'city':'cities'}{found.length>8?' · First eight shown':''}</small>}
    {found.slice(0,8).map(c=><button type="button" key={c.id} onClick={()=>onItem?.('cityModels',cityItem(c))}>{c.city} · {c.country}<b>{c.projects.length}</b></button>)}
  </div>;
}
export default function CityModels({city}:{city:ModelCity}) {
  const [query,setQuery] = useState('');
  const list = city.projects.filter(p => [p.name,p.summary,p.maker,...p.sources].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="map-city-models">
    <header><Boxes size={16}/> 3D &amp; 4D projects <b>{list.length}</b></header>
    <small>{city.country} · <a href="https://asturksever.github.io/Geoscope/" target="_blank" rel="noreferrer">Geoscope</a> {city.edition}</small>
    <p>City reference point. Models may simulate conditions. Check the original project for timing and reuse rights.</p>
    {city.projects.length > 4 && <input type="search" placeholder="Search projects and data" aria-label="Search projects and data" value={query} onChange={e=>setQuery(e.target.value)}/>}
    {!list.length && <p>No projects match this search.</p>}
    {list.map(project => {
      const href = projectUrl(project.url);
      if (!href) return null;
      return <a key={project.id} href={href} rel="noreferrer" target="_blank">
        <strong>{project.name}<ArrowUpRight size={14}/></strong>
        <small>{new URL(href).hostname} · {project.rights && project.rights !== 'not_stated' ? project.rights : 'Check licence'}</small>
        <p>{project.summary}</p>{project.sources.length>0 && <small>{project.sources.join(' · ')}</small>}
      </a>;
    })}
  </section>;
}
