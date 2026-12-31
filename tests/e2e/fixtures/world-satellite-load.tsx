import React,{useCallback} from 'react';import {createRoot} from 'react-dom/client';
import {GlobeView} from '../../../src/features/world-map/ui/components/GlobeView';
import './appStyles';
import '../../../src/features/world-map/ui/components/satelliteDetails.css';

// The marker elements Google would provide. Each `position` write is work Google's renderer must do.
(window as any).positionWrites=0;
class MarkerElement extends HTMLElement{value:unknown;set position(next:unknown){(window as any).positionWrites++;this.value=next;}get position(){return this.value;}}
customElements.define('gmp-marker-3d-interactive',MarkerElement);
customElements.define('gmp-marker-3d',class extends MarkerElement{});

const news=Array.from({length:720},(_,i)=>({id:'fixture-'+i,title:'Synthetic geolocated record '+i,lat:-60+(i%24)*5,lng:-175+Math.floor(i/24)*11.5,source:'Fixture',sourceType:'news-feed',region:'global',category:'world',priority:'normal'})) as any;
const empty:any[]=[];
// Performance mode is on unless switched off (80/40/40/100 satellites, 3 s ticks); `?full` draws the caps (640, 1 s).
const active={newsWorld:true,satellites:true,satellitesGps:true,satellitesWeather:true,satellitesStarlink:true,performanceMode:!location.search.includes('full')};
function Fixture(){
 const nothing=useCallback(()=>{},[]);
 return <div style={{position:'relative',width:'100vw',height:'100vh'}}>
  <GlobeView activeLayers={active} searchedLocation={null} onLayerHealth={nothing} onMarkerClick={nothing} newsGeoPoints={news} trafficFeatures={empty} gmailPins={empty}/>
 </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
