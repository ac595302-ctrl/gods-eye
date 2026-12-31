import * as THREE from 'three';
import {createCategoryModelScene,mapOverlay} from '../../../src/features/world-map/ui/components/categoryModelRenderer';
import {orbitalPoint,syncCameraToMap,type MapCamera} from '../../../src/features/world-map/ui/components/orbitalModelRenderer';
import type {CategoryModelRow,MapModelCategory} from '../../../src/features/world-map/runtime/categoryModels';
import {createRoot} from 'react-dom/client';
import NewsCardLayer from '../../../src/features/world-map/ui/components/NewsCardLayer';
import './appStyles';
import '../../../src/features/world-map/ui/mapThemes.css';
import '../../../src/features/world-map/ui/components/satelliteDetails.css';

/** Browser fixture: the category model overlay over a SYNTHETIC globe (a plain shaded ellipsoid with a graticule; no
 * Google imagery, no key) at MADE-UP positions. It shows the models, their instancing and their placement only. */
const views:Record<string,{lat:number;lng:number;range:number;tilt:number;heading:number}>={
 pacific:{lat:18,lng:160,range:16_000_000,tilt:0,heading:0},
 atlantic:{lat:30,lng:-40,range:14_000_000,tilt:0,heading:0},
 japan:{lat:35.4,lng:138.2,range:2_400_000,tilt:48,heading:20},
 iceland:{lat:63.4,lng:-20.2,range:520_000,tilt:55,heading:0},
 texas:{lat:30.2,lng:-96.8,range:420_000,tilt:58,heading:15},
 texasClose:{lat:29.62,lng:-96.45,range:26_000,tilt:62,heading:300},
 population:{lat:30.6,lng:-97.2,range:1_400_000,tilt:58,heading:10},
};
const view=views[new URLSearchParams(location.search).get('view')||'pacific']||views.pacific;
const map=Object.assign(document.createElement('div'),{center:{lat:view.lat,lng:view.lng,altitude:0},range:view.range,heading:view.heading,tilt:view.tilt,fov:35}) as unknown as MapCamera;
const stage=document.createElement('div');stage.style.cssText='position:fixed;inset:0';document.getElementById('root')!.append(stage);
const back=document.createElement('canvas'),front=document.createElement('span');
back.style.cssText='position:absolute;inset:0;width:100%;height:100%';stage.append(back,front);
front.setAttribute('role','img');front.setAttribute('aria-label','Category models');

// The synthetic globe, drawn with the same camera as the overlay.
const renderer=new THREE.WebGLRenderer({canvas:back,antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,1,150_000_000);
const A=6378137,E2=6.69437999014e-3;
const earth=new THREE.Mesh(new THREE.SphereGeometry(1,128,96),new THREE.MeshStandardMaterial({color:0x14324a,roughness:.95}));earth.scale.set(A,A,A*Math.sqrt(1-E2));scene.add(earth);
const lines:THREE.Vector3[]=[];
for(let lat=-75;lat<=75;lat+=15)for(let lng=-180;lng<180;lng+=3)lines.push(orbitalPoint(lat,lng,2000),orbitalPoint(lat,lng+3,2000));
for(let lng=-180;lng<180;lng+=15)for(let lat=-87;lat<87;lat+=3)lines.push(orbitalPoint(lat,lng,2000),orbitalPoint(lat+3,lng,2000));
scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines),new THREE.LineBasicMaterial({color:0x2c5672,transparent:true,opacity:.55})));
scene.add(new THREE.HemisphereLight(0xdfe9f2,0x0a1520,1.6));const sun=new THREE.DirectionalLight(0xffffff,1.4);scene.add(sun);
const drawBack=()=>{const width=back.clientWidth,height=back.clientHeight;renderer.setSize(width,height,false);syncCameraToMap(camera,map,width,height);sun.position.copy(camera.position);renderer.render(scene,camera);};

const rows:CategoryModelRow[]=[];
const add=(category:MapModelCategory,points:Array<[number,number]>)=>points.forEach(([lat,lng],i)=>rows.push({id:`${category}-${i}`,category,lat,lng}));
add('earthquake',[[35.6,140.1],[38.3,142.4],[33.2,131.8],[-33.4,-71.6],[-20.2,-70.1],[61.2,-149.9],[19.4,-155.3],[-6.2,130.5],[14.5,121],[-15.4,-173.2],[37.8,-122.3],[40.8,29.9]]);
add('volcano',[[63.63,-19.62],[19.41,-155.28],[37.75,14.99],[-0.68,-78.44],[56.06,160.64]]);
add('wildfire',[[38.9,-121.5],[-33.7,150.3],[-12.4,131.0],[61.5,-115.0]]);
add('storm',[[24.5,-87.0],[15.2,129.0],[-18.5,60.0]]);
add('ice',[[78.0,-20.0],[-70.5,-35.0]]);
add('flood',[[23.8,90.4],[29.9,-90.1]]);
add('natural_event',[[23.0,13.0]]);
add('fire_detection',Array.from({length:24},(_,i)=>[-15-i*.6,128+i*1.1] as [number,number]));
add('earthquake',[[64.0,-21.0],[63.8,-22.5]]);
add('ice',[[64.4,-16.4]]);
// World dataset symbols (27 Nov 2026), made-up positions around central Texas.
add('airport',[[30.19,-97.67],[29.98,-95.34]]);add('airfield',[[30.6,-97.3]]);add('heliport',[[30.3,-97.0]]);
add('power_nuclear',[[29.66,-96.5]]);add('power_thermal',[[31.0,-96.7]]);add('power_hydro',[[30.55,-98.3]]);
add('power_wind',[[31.4,-97.9]]);add('power_solar',[[29.8,-98.2]]);add('power_other',[[30.9,-95.7]]);add('power_coal',[[31.6,-96.2]]);add('power_gas',[[30.2,-95.4]]);add('power_storage',[[30.1,-97.6]]);add('conflict_event',[[29.6,-96.6]]);
// Population columns (MADE-UP people per hexagon on a 0.4° grid around made-up city centres), as the globe draws them:
// height from the square root of the people, shaded against the most populated.
if(new URLSearchParams(location.search).get('view')==='population'){
 const centres:Array<[number,number,number]>=[[29.76,-95.37,1_600_000],[32.78,-96.8,1_300_000],[30.27,-97.74,900_000],[29.42,-98.49,1_100_000],[31.55,-97.15,250_000]];
 const cells:Array<{lat:number;lng:number;people:number}>=[];
 for(let lat=27.6;lat<=33.6;lat+=.4)for(let lng=-100;lng<=-93.6;lng+=.4){
  const people=centres.reduce((sum,[clat,clng,peak])=>sum+peak*Math.exp(-((lat-clat)**2+(lng-clng)**2)/.18),0)+2_000;
  cells.push({lat,lng,people});
 }
 const top=Math.max(...cells.map(cell=>cell.people));
 cells.forEach((cell,i)=>rows.push({id:`pop-${i}`,category:'population_column',lat:cell.lat,lng:cell.lng,heightMetres:300+2.5*Math.pow(cell.people,.75),footprintMetres:16_000,shade:Math.sqrt(cell.people/top)}));
}
const overlay=createCategoryModelScene(mapOverlay(map,stage),front,new AbortController().signal);
overlay.update(rows);
drawBack();
(window as any).categoryFixture={rows:rows.length,categories:new Set(rows.map(row=>row.category)).size};
// ?cards: the named places (NewsCardLayer, HTML above the map; the first is open, the second a chip) on this camera; &look=construct puts them in the
// Construct look's frame. Made-up stories at the view centre and one beside it.
if(new URLSearchParams(location.search).has('cards')){
 const look=new URLSearchParams(location.search).get('look')||'ops',frame=document.createElement('div');
 frame.className='world-globe-frame';frame.dataset.mapTheme=look;frame.style.cssText='position:absolute;inset:0';stage.append(frame);
 (window as any).cardClicked='';
 const places=[{id:'centre',lat:view.lat,lng:view.lng,place:'Fixture place',stories:3,approximate:false,image:'',source:'Fixture source',title:'Fixture story at the centre of the view, with a headline long enough to wrap',onSelect:()=>{(window as any).cardClicked='centre';}},
  {id:'beside',lat:view.lat+view.range/111_000*.12,lng:view.lng+view.range/111_000*.18,place:'Elsewhere',stories:1,approximate:true,image:'',source:'Another source',title:'A second fixture story',onSelect:()=>{(window as any).cardClicked='beside';}}];
 createRoot(frame).render(<NewsCardLayer map={map as any} places={places}/>);
}
document.title='Synthetic category models · '+rows.length;
