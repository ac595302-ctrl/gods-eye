import {buildSceneFromSpec} from '../buildSceneFromSpec';
import type {CloudPart,NodeRef,NodeScene,SceneGroup,SceneLabel} from '../nodeScene';
import type {NodeSceneSpec} from '../../../shared/nodeSceneSpec';

/** Points where they are, on the measured ground (owner, 28 Nov 2026: "a Gaussian splat node topography of the location
 * ... and then have the plants themselves be node models of their plants"; Analytics "format to this new standard").
 * Any host gives points with an optional model each (World Map's kind models for a layer, or the neutral pin); this
 * draws the ground of the box (terrain tiles) as a closed surface of oriented discs with hillshade and height colours
 * baked in, the sea flat, a plinth, state and country lines, the largest towns named, and each point's model standing
 * on the ground, sized by its value, with an optional ring. Presentation only: the host's rows stay the data; a model is
 * a symbol for its kind, never the place's own shape; the ground is raised by a stated factor so relief can be seen.
 * Map frame: x east, y north, z up (the 'geo' camera's view). */

import {type GeoBox,type OutlineLines,type TerrainGrid,type TownPoint} from './terrainGrid';
export {decodeTerrain,type GeoBox,type OutlineLines,type TerrainAnswer,type TerrainGrid,type TownPoint} from './terrainGrid';

const NONE=-32768,WIDTH=4.4,MAX_EXAGGERATION=25,RELIEF_TARGET=.24,MODEL_BUDGET=180_000,TOWN_LABELS=12,PLINTH=.06;


/** The box a scene shows: the points' own extent with a margin, at least 0.25 degrees across, inside the view box. */
export function sceneBox(points:ReadonlyArray<{lat:number;lng:number}>,view:GeoBox):GeoBox{
 if(!points.length)return view;
 let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity;
 for(const point of points){west=Math.min(west,point.lng);east=Math.max(east,point.lng);south=Math.min(south,point.lat);north=Math.max(north,point.lat);}
 const margin=Math.max(.12,(east-west)*.12,(north-south)*.12),half=.125;
 const cx=(west+east)/2,cy=(south+north)/2;
 west=Math.min(west-margin,cx-half);east=Math.max(east+margin,cx+half);south=Math.min(south-margin,cy-half);north=Math.max(north+margin,cy+half);
 return {west:Math.max(-180,west),east:Math.min(180,east),south:Math.max(-85,south),north:Math.min(85,north)};
}

const linear=(value:number)=>{const c=value/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;};
const rgb=(hex:string):[number,number,number]=>[linear(parseInt(hex.slice(1,3),16)),linear(parseInt(hex.slice(3,5),16)),linear(parseInt(hex.slice(5,7),16))];
// Ground colours by height, muted to sit on the app's navy: lowland green, grass, dry upland, rock, snow.
const LAND:[number,[number,number,number]][]=[[0,rgb('#3b6b56')],[.25,rgb('#5f8559')],[.5,rgb('#8a8458')],[.75,rgb('#9b8f7c')],[1,rgb('#c9ccc8')]];
const WATER_SHALLOW=rgb('#1f4f70'),WATER_DEEP=rgb('#0f2c48');
function landColour(t:number):[number,number,number]{
 const x=Math.max(0,Math.min(1,t));
 for(let index=1;index<LAND.length;index++)if(x<=LAND[index][0]){const [a,ca]=LAND[index-1],[b,cb]=LAND[index],f=(x-a)/(b-a);return [ca[0]+(cb[0]-ca[0])*f,ca[1]+(cb[1]-ca[1])*f,ca[2]+(cb[2]-ca[2])*f];}
 return LAND[LAND.length-1][1];
}

/** The neutral marker for a point whose kind has no model: a post with a disc, never implying a building. */
export const PIN_MODEL:NodeSceneSpec={version:1,title:'Point',summary:'A post with a disc, for a row with a position and no kind model.',space:'object',units:'m',
 basis:{kind:'illustration',note:'A marker for a row with a position. It is not a picture of the place.'},
 groups:[{id:'post',label:'Post',color:'#c5d3de',material:'plastic'},{id:'disc',label:'Disc',color:'#7fc4dc',material:'matte'}],
 parts:[{id:'base',label:'base',group:'disc',shape:'cylinder',size:[6,.5,6],at:[0,.25,0],count:120,details:[]},{id:'post',label:'post',group:'post',shape:'cylinder',size:[.7,7,.7],at:[0,3.75,0],count:120,details:[]},
  {id:'head',label:'head',group:'disc',shape:'cylinder',size:[3,1,3],at:[0,7.6,0],count:120,details:[]}] as NodeSceneSpec['parts'],
 points:[],links:[],arrangements:[{id:'as-built',label:'As built',description:'The marker as it stands.',axes:[{label:'Height'}],layout:'as-built'}]} as NodeSceneSpec;

type Model={scene:NodeScene;width:number;floor:number;cx:number;cz:number};
const modelCache=new Map<string,Model>();
/** A model sampled at `count` nodes per part (cached by key and count), unchanged in shape. */
function modelFor(key:string,spec:NodeSceneSpec,count:number):Model{
 const cacheKey=`${key}:${count}`,held=modelCache.get(cacheKey);
 if(held)return held;
 const sampled:NodeSceneSpec={...spec,parts:spec.parts.map(part=>({...part,count}))};
 const scene=buildSceneFromSpec(sampled),positions=scene.formations[0].positions;
 let low=Infinity,high=-Infinity,front=Infinity,back=-Infinity,floor=Infinity;
 for(let index=0;index<positions.length;index+=3){low=Math.min(low,positions[index]);high=Math.max(high,positions[index]);floor=Math.min(floor,positions[index+1]);front=Math.min(front,positions[index+2]);back=Math.max(back,positions[index+2]);}
 // Stood on its lowest node and centred on its footprint, whatever frame the builder fitted it to.
 const model={scene,width:Math.max(1e-6,high-low,back-front),floor,cx:(low+high)/2,cz:(front+back)/2};
 if(modelCache.size>64)modelCache.clear();
 modelCache.set(cacheKey,model);
 return model;
}

/** The map frame a located scene uses (x east, y north, z up), shared with the host so it can place a selection ring
 * exactly where the scene draws a point. */
export function locatedFrame(box:GeoBox,terrain:TerrainGrid|null){
 const cx=(box.west+box.east)/2,cy=(box.south+box.north)/2,squeeze=Math.cos(cy*Math.PI/180);
 const k=WIDTH/Math.max((box.east-box.west)*squeeze,box.north-box.south,1e-6);
 // Height: metres to scene units at true scale, raised so the relief in view stands about 0.3 high (at most 25 times).
 const landMax=terrain?Math.max(0,terrain.max):0,landMin=terrain?Math.max(0,Math.min(terrain.min,landMax)):0;
 const natural=Math.max(1e-9,(landMax-landMin)/111_320*k);
 // Also limited by slope: steep ground (the 98th percentile of cell-to-cell rises) stays at most 0.5 rise per cell, so
 // a mountain range seen across a continent stays a surface, not steps of overlapping discs (native, 28 Nov 2026).
 const raise=terrain?Math.max(1,Math.min(MAX_EXAGGERATION,Math.round(RELIEF_TARGET/natural),Math.floor(.5/Math.max(1e-9,steepSlope(terrain))))):1;
 const X=(lng:number)=>(lng-cx)*squeeze*k,Y=(lat:number)=>(lat-cy)*k,Z=(metres:number)=>Math.max(0,metres)/111_320*k*raise;
 const metresAt=(lng:number,lat:number)=>{
  if(!terrain)return 0;
  const fx=(lng-terrain.west)/(terrain.east-terrain.west)*terrain.columns-.5,fy=(terrain.north-lat)/(terrain.north-terrain.south)*terrain.rows-.5;
  const c=Math.max(0,Math.min(terrain.columns-1,Math.round(fx))),r=Math.max(0,Math.min(terrain.rows-1,Math.round(fy))),value=terrain.metres[r*terrain.columns+c];
  return value===NONE?0:value;
 };
 return {X,Y,Z,metresAt,raise,squeeze,k,landMax,landMin,place:(lng:number,lat:number):[number,number,number]=>[X(lng),Y(lat),Z(metresAt(lng,lat))]};
}

/** The 98th percentile of rise per run between neighbouring land cells at true height (metres over ground metres). */
function steepSlope(terrain:TerrainGrid){
 const {columns,rows,metres}=terrain,cellX=(terrain.east-terrain.west)/columns*111_320*Math.cos((terrain.south+terrain.north)/2*Math.PI/180),cellY=(terrain.north-terrain.south)/rows*111_320;
 const slopes:number[]=[];
 for(let r=0;r<rows-1;r++)for(let c=0;c<columns-1;c++){
  const here=metres[r*columns+c],east=metres[r*columns+c+1],south=metres[(r+1)*columns+c];
  if(here===NONE||here<=0)continue;
  if(east!==NONE&&east>0)slopes.push(Math.abs(east-here)/Math.max(1,cellX));
  if(south!==NONE&&south>0)slopes.push(Math.abs(south-here)/Math.max(1,cellY));
 }
 if(!slopes.length)return 0;
 slopes.sort((a,b)=>a-b);
 return slopes[Math.min(slopes.length-1,Math.floor(slopes.length*.98))];
}

/** A point model's ground width in scene units: smaller as more points share the box, so clusters stay readable. */
export const pointFootprint=(count:number)=>Math.min(.17,1.1/Math.sqrt(count+4));
/** A point's size relative to the middle value in view (square root, 0.55 to 1.45); 0.8 when it has none. */
export const sizeFactor=(size:number|null,median:number)=>size&&size>0?Math.max(.55,Math.min(1.45,Math.sqrt(size/Math.max(1e-9,median)))):.8;
export const medianSize=(rows:ReadonlyArray<{size:number|null}>)=>{const sizes=rows.map(row=>Math.max(0,row.size??0)).filter(value=>value>0).sort((a,b)=>a-b);return sizes.length?sizes[Math.floor(sizes.length/2)]:1;};

/** One point for a located scene. `model`: its kind's construct (key names it for caching), or null for the pin.
 * `ring`: a colour for a ring on the ground around it (an edit, say). `dim`: drawn in a muted colour (removed). */
export type LocatedPoint={id:string;label:string;lat:number;lng:number;size:number|null;model:{key:string;spec:NodeSceneSpec}|null;ref:NodeRef;details:Array<[string,string]>;ring?:string|null;dim?:boolean};

export function locatedScene({title,points,terrain,outlines,towns,box,source,legend,note}:{title:string;points:ReadonlyArray<LocatedPoint>;terrain:TerrainGrid|null;outlines:ReadonlyArray<OutlineLines>;
 towns:ReadonlyArray<TownPoint>;box:GeoBox;source:string;legend:string;note:string}):NodeScene|null{
 if(!points.length)return null;
 const rows=points;
 const {X,Y,Z,metresAt,raise,squeeze,k,landMax}=locatedFrame(box,terrain);

 const positions:number[]=[],normals:number[]=[],partOf:number[]=[],tints:number[]=[],parts:CloudPart[]=[],labels:SceneLabel[]=[];
 const groups:SceneGroup[]=[{id:'ground',label:'Ground',color:'#4f7350',material:'matte'},{id:'water',label:'Sea',color:'#1f4f70',material:'matte'},
  {id:'border',label:'Borders',color:'#9fc3d8',material:'matte'},{id:'town',label:'Towns',color:'#e8eef3',material:'matte'}];
 const groupIds=new Set(groups.map(group=>group.id));
 const push=(x:number,y:number,z:number,part:number,normal:[number,number,number]=[0,0,0],tint:[number,number,number]|null=null)=>{
  positions.push(x,y,z);normals.push(normal[0],normal[1],normal[2]);partOf.push(part);if(tint)tints.push(tint[0],tint[1],tint[2]);else tints.push(NaN,NaN,NaN);
 };

 // Ground: one disc per grid cell, facing the slope, coloured by height above the sea (the same colour for the same
 // height in every view) and lit from the north-west; the sea flat at sea level, darker where deeper.
 if(terrain){
  const groundDetails:Array<[string,string]>=[['Elevation',`${terrain.min.toLocaleString()} to ${terrain.max.toLocaleString()} m`],['Height shown',raise>1?`${raise} times true height`:'True height'],['Source',terrain.attribution],
   ...(terrain.missingTiles?[['Missing',`${terrain.missingTiles} of ${terrain.tiles} tiles could not be read; shown flat`] as [string,string]]:[])];
  const ref={kind:'observation' as const,id:`terrain:${terrain.zoom}:${terrain.west.toFixed(3)},${terrain.south.toFixed(3)}`};
  const ground=parts.push({id:'ground',label:'Ground elevation',tone:0,group:'ground',size:1.45,ref,details:groundDetails})-1;
  const sea=parts.push({id:'sea',label:'Sea',tone:0,group:'water',size:1.45,ref,details:groundDetails})-1;
  const {columns,rows:gridRows}=terrain,cell=(terrain.east-terrain.west)/columns,cellY=(terrain.north-terrain.south)/gridRows;
  const scale=Math.max(1500,landMax),light=[-.5,.5,.707] as const;
  const zAt=(c:number,r:number)=>{const v=terrain.metres[Math.max(0,Math.min(gridRows-1,r))*columns+Math.max(0,Math.min(columns-1,c))];return Z(v===NONE?0:v);};
  for(let r=0;r<gridRows;r++)for(let c=0;c<columns;c++){
   const value=terrain.metres[r*columns+c];
   if(value===NONE)continue;
   const lng=terrain.west+(c+.5)*cell,lat=terrain.north-(r+.5)*cellY,x=X(lng),y=Y(lat),z=Z(value);
   const dx=(zAt(c+1,r)-zAt(c-1,r))/(2*cell*squeeze*k),dy=(zAt(c,r-1)-zAt(c,r+1))/(2*cellY*k);
   const length=Math.hypot(dx,dy,1),n:[number,number,number]=[-dx/length,-dy/length,1/length];
   if(value<=0){const depth=Math.min(1,-value/200);push(x,y,0,sea,[0,0,1],[WATER_SHALLOW[0]+(WATER_DEEP[0]-WATER_SHALLOW[0])*depth,WATER_SHALLOW[1]+(WATER_DEEP[1]-WATER_SHALLOW[1])*depth,WATER_SHALLOW[2]+(WATER_DEEP[2]-WATER_SHALLOW[2])*depth]);continue;}
   // Relief is carried by the baked hillshade at full slope; each disc faces half its slope, so neighbouring discs on a
   // steep face do not read as separate scales (native, 28 Nov 2026: Rockies and Sierra Madre looked like pebbles).
   const shade=Math.max(0,n[0]*light[0]+n[1]*light[1]+n[2]*light[2]),base=landColour(value/scale),lit=Math.min(1.12,.42+.72*shade);
   const facing=Math.hypot(dx*.5,dy*.5,1),face:[number,number,number]=[-dx*.5/facing,-dy*.5/facing,1/facing];
   push(x,y,z,ground,face,[Math.min(.86,base[0]*lit),Math.min(.86,base[1]*lit),Math.min(.86,base[2]*lit)]);
  }
  // A plinth on the four edges, so the ground reads as a cut block of land rather than a sheet.
  const plinth=parts.push({id:'plinth',label:'Edge of the area shown',tone:0,color:'#16222c',size:1.45,ref,details:groundDetails})-1;
  const edge=(c:number,r:number,normal:[number,number,number])=>{
   const value=terrain.metres[r*columns+c],lng=terrain.west+(c+.5)*cell,lat=terrain.north-(r+.5)*cellY,top=value===NONE?0:Z(value<=0?0:value),x=X(lng),y=Y(lat);
   for(let z=top;z>-PLINTH;z-=cell*squeeze*k)push(x,y,z,plinth,normal,[.012,.02,.03]);
  };
  for(let c=0;c<columns;c++){edge(c,0,[0,1,0]);edge(c,gridRows-1,[0,-1,0]);}
  for(let r=0;r<gridRows;r++){edge(0,r,[-1,0,0]);edge(columns-1,r,[1,0,0]);}
 }

 // Borders: the state, province and country lines in view, as dots along each line just above the ground.
 const step=WIDTH/420;
 for(const outline of outlines){
  let part=-1;
  for(const line of outline.lines)for(let index=1;index<line.length;index++){
   const [lng0,lat0]=line[index-1],[lng1,lat1]=line[index],length=Math.hypot(X(lng1)-X(lng0),Y(lat1)-Y(lat0)),n=Math.max(1,Math.ceil(length/step));
   for(let s=0;s<n;s++){
    const f=s/n,lng=lng0+(lng1-lng0)*f,lat=lat0+(lat1-lat0)*f;
    if(lng<box.west||lng>box.east||lat<box.south||lat>box.north)continue;
    if(part<0)part=parts.push({id:`border:${outline.id}`,label:outline.label,tone:0,group:'border',size:.55,ref:{kind:'observation',id:`outline:${outline.id}`},details:[['Border',outline.level==='country'?'Country':'State or province'],['Source','Natural Earth 1:10m']]})-1;
    push(X(lng),Y(lat),Z(metresAt(lng,lat))+.004,part);
   }
  }
 }

 // Towns: the largest in the box, each a short pin with its name.
 for(const town of [...towns].filter(town=>town.lng>=box.west&&town.lng<=box.east&&town.lat>=box.south&&town.lat<=box.north)
  .sort((a,b)=>(b.population??0)-(a.population??0)).slice(0,TOWN_LABELS)){
  const part=parts.push({id:`town:${town.id}`,label:town.label,tone:0,group:'town',size:.8,ref:{kind:'observation',id:town.id},
   details:[['Place',town.label],['People',town.population===null?'Not stated':town.population.toLocaleString()],['Source','GeoNames']]})-1;
  const x=X(town.lng),y=Y(town.lat),z=Z(metresAt(town.lng,town.lat));
  for(let s=0;s<6;s++)push(x,y,z+s*.012,part);
  labels.push({index:positions.length/3-1,text:town.label});
 }

 // The points: each its model standing on the ground where its row says, sized by its value, with its ring.
 const median=medianSize(rows),footprint=pointFootprint(rows.length),perPart=Math.max(24,Math.min(400,Math.floor(MODEL_BUDGET/Math.max(1,rows.length)/5)));
 for(const row of rows){
  const chosen=row.model??{key:'pin',spec:PIN_MODEL},spec=chosen.spec,model=modelFor(chosen.key,spec,perPart),modelPositions=model.scene.formations[0].positions,modelNormals=model.scene.formations[0].normals;
  const factor=sizeFactor(row.size,median),scale=footprint*factor/model.width;
  const [x,y,z]=[X(row.lng),Y(row.lat),Z(metresAt(row.lng,row.lat))];
  // One legend entry per kind of model; each part keeps its own colour.
  const group=`model:${chosen.key}`;
  if(!groupIds.has(group)){groups.push({id:group,label:spec.title,color:spec.groups[0]?.color||'#c5ccd2',material:spec.groups[0]?.material||'matte'});groupIds.add(group);}
  const first=parts.length;
  for(const part of model.scene.cloud!.parts){
   const colour=row.dim?'#6d5a5a':part.color||spec.groups.find(item=>item.id===part.group)?.color||'#c5ccd2';
   parts.push({id:`${row.id}:${part.id}`,label:row.label||row.id,tone:0,group,color:colour,ref:row.ref,details:row.details});
  }
  const partMap=model.scene.cloud!.part;
  for(let index=0;index<partMap.length;index++){
   const mx=modelPositions[index*3]-model.cx,my=modelPositions[index*3+1]-model.floor,mz=modelPositions[index*3+2]-model.cz;
   const normal:[number,number,number]=modelNormals?[modelNormals[index*3],-modelNormals[index*3+2],modelNormals[index*3+1]]:[0,0,0];
   push(x+mx*scale,y-mz*scale,z+my*scale,first+partMap[index],normal);
  }
  if(row.ring){
   const part=parts.push({id:`${row.id}:ring`,label:row.label||row.id,tone:0,color:row.ring,size:.7,ref:row.ref,details:row.details})-1,radius=footprint*factor*.75;
   for(let s=0;s<36;s++){const angle=s/36*Math.PI*2;push(x+Math.cos(angle)*radius,y+Math.sin(angle)*radius,z+.006,part);}
  }
 }

 const raised=raise>1?`raised ${raise} times`:'at true height';
 return {version:1,title,space:'geo',solid:true,source,labels,groups,
  nodes:[],cloud:{parts,part:Uint32Array.from(partOf),tints:Float32Array.from(tints)},
  formations:[{id:'land',label:'On the land',description:`Each point where its row says it is${terrain?`, on the measured ground (${raised})`:''}.`,positions:Float32Array.from(positions),normals:Float32Array.from(normals),
   axes:[{label:'West to east'},{label:'South to north'},{label:raise>1?`Height, ${raise} times true`:'Height'}]}],
  legend,
  basis:{kind:'source',note:`${note}; borders from Natural Earth; town names from GeoNames${terrain?`; ground from terrain tiles (${terrain.attribution})`:''}. Models are symbols for each kind, not the places' own shapes.`}};
}
