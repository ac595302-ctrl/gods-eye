import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './appStyles';
import {OverlayPanels} from '../../../src/features/world-map/ui/components/OverlayPanels';
import CameraTray from '../../../src/features/world-map/ui/components/CameraTray';
import WorldViewDock from '../../../src/features/world-map/ui/components/WorldViewDock';
import {useMapLaneRoot} from '../../../src/features/world-map/ui/mapLane';
import {closeCard,keptCardId,raiseCard,readKeptCards,writeKeptCards,type KeptCard} from '../../../src/features/world-map/ui/keptCards';

// Synthetic places and pictures only.
const picture='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#16324a"/><rect x="0" y="230" width="640" height="130" fill="#0b1d2c"/></svg>');
const camera=(id:string)=>({name:`Synthetic camera ${id}`,lat:40.7+Number(id)/100,lng:-74,cameraId:id,spots:['CCTV'],image:picture,summary:'Synthetic',publicTrafficCamera:{id,name:`Synthetic camera ${id}`,providerLabel:'Synthetic provider',imageUrl:picture}});
const story=(id:string)=>({name:`Synthetic story ${id}`,lat:30,lng:-97+Number(id),summary:'Synthetic summary.',url:`https://news.example/${id}`,newsGeoPoint:{id,title:`Synthetic story ${id}`,source:'Synthetic Wire',url:`https://news.example/${id}`,summary:'Synthetic summary.',lat:30,lng:-97+Number(id),locationName:'Fixture City',category:'world',priority:'standard',publishedAt:new Date().toISOString(),sourceType:'fixture'}});
const cluster = () => ({...story('1'),newsCluster:{id:'fixture-cluster',place:'Fixture City',members:[story('1').newsGeoPoint,story('2').newsGeoPoint,story('3').newsGeoPoint]}});
function Fixture(){
 const root=useRef<HTMLElement|null>(null);useMapLaneRoot(root);
 const [selected,setSelected]=useState<any>(null),[cards,setCards]=useState<KeptCard[]>(()=>readKeptCards());
 useEffect(()=>{writeKeptCards(cards);},[cards]);
 useEffect(()=>{const id=selected&&keptCardId(selected);if(id&&cards.some(card=>card.id===id)){setCards(value=>raiseCard(value,id));setSelected(null);}},[selected]);
 return <main ref={root} style={{position:'relative',height:'100vh',background:'radial-gradient(ellipse at 58% 45%,#1c2b47 0,#091220 38%,#020811 75%)',overflow:'hidden'}}>
  <div style={{position:'absolute',bottom:6,left:6,zIndex:99999,display:'flex',gap:6}}><button onClick={()=>setSelected(cluster())}>Select cluster</button>{['1','2','3'].map(id=><React.Fragment key={id}><button onClick={()=>setSelected(camera(id))}>Select camera {id}</button><button onClick={()=>setSelected(story(id))}>Select story {id}</button></React.Fragment>)}</div>
  <WorldViewDock><CameraTray cards={cards} onRemove={id=>setCards(value=>closeCard(value,id))} onOpen={id=>setCards(value=>raiseCard(value,id))}/></WorldViewDock>
  <OverlayPanels activeLayers={{}} toggleLayer={()=>{}} onSearch={()=>{}} searchedLocationInfo={selected} clearSearch={()=>setSelected(null)} onWireClick={setSelected} keptCards={cards} onKeptCards={setCards}/>
 </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
