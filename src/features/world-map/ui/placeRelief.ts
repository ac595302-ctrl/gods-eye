import {NO_HEIGHT,type GeoBox,type OutlineLines,type TerrainGrid,type TownPoint} from '../../../components/nodeEngine/located/terrainGrid';

/** A place's own ground as its card picture when no photo of it is listed (owner, 28 Nov 2026: "make sure every
 * location has an image"). Drawn from the elevation tiles World Map already reads: shaded relief in the sidebar's navy
 * and steel, the sea flat and dark, borders and a few town names over it, and the place marked. It is a picture of the
 * measured ground, labelled as such and never as a photo; the relief is raised by a stated factor so gentle ground can
 * be read. Pure functions here (box, shading); the card paints and keeps the result for the session. */

export type ReliefPlace={lat:number;lng:number;level:string|null;subtype:string;areaKm2:number|null;population:number|null;
 /** Places under it spread this far from the centre (a county with no position of its own). */
 spreadKm?:number|null};
export const RELIEF_ASPECT=2.6;
/** Height colour is absolute (pale only above about 3,200 m), so a plain never looks like uplands because it is the
 * highest ground in its own box. The raise is capped: beyond it coarse cells show tile noise rather than ground. */
const TINT_TOP=3200,MAX_RAISE=15;
/** Where the place sits: a little above the middle, clear of the title over the bottom of the picture. */
const MARK_FROM_TOP=.42;

/** How far the picture reaches around the place, in km from the place to the top and bottom edges together / 2. */
export function reliefRadiusKm(place:ReliefPlace):number{
 if(place.spreadKm!==undefined&&place.spreadKm!==null)return Math.max(6,Math.min(900,place.spreadKm*1.25));
 if(place.areaKm2&&place.areaKm2>0)return Math.max(4,Math.min(2200,Math.sqrt(place.areaKm2/Math.PI)*1.25));
 const level=place.level||place.subtype;
 if(level==='country')return 900;
 if(level==='region')return 250;
 if(level==='district')return 22;
 const people=place.population??0;
 return people>=1_000_000?28:people>=100_000?14:7;
}

/** The box of the picture: `aspect` wide for each unit tall, the place a little above the middle; never across 180°
 * (the terrain route reads one side), shifted inside the world instead, so the mark is placed from the box it got. */
export function reliefBox(place:ReliefPlace,aspect=RELIEF_ASPECT):GeoBox{
 const radius=reliefRadiusKm(place),tall=2*radius/111.32;
 const across=Math.min(360,tall*aspect/Math.max(.08,Math.cos(place.lat*Math.PI/180)));
 let north=Math.min(85,place.lat+tall*MARK_FROM_TOP),south=Math.max(-85,north-tall);
 if(south===-85)north=Math.min(85,south+tall);
 let west=place.lng-across/2,east=place.lng+across/2;
 if(west< -180){east=Math.min(180,east+(-180-west));west=-180;}
 if(east>180){west=Math.max(-180,west-(east-180));east=180;}
 return {west,south,east,north};
}

/** RGBA for each grid cell: hillshade (light from the north-west, 45° up) on an absolute navy-to-steel height scale; water (at or
 * below sea level) flat dark navy; cells with no height a neutral dark. `raised` is the factor applied to heights so the
 * steepest tenth of the land reads as about 40°, between 1 and 15, said in the card. */
export function shadeRelief(grid:Pick<TerrainGrid,'west'|'south'|'east'|'north'|'columns'|'rows'|'metres'>):{pixels:Uint8ClampedArray;raised:number;water:number;land:number}{
 const {columns,rows,metres}=grid,middle=(grid.north+grid.south)/2;
 const cellX=Math.max(1,(grid.east-grid.west)/columns*111_320*Math.cos(middle*Math.PI/180)),cellY=Math.max(1,(grid.north-grid.south)/rows*111_320);
 const at=(column:number,row:number)=>{const value=metres[Math.max(0,Math.min(rows-1,row))*columns+Math.max(0,Math.min(columns-1,column))];return value===NO_HEIGHT?NaN:value;};
 const slopes:number[]=[];
 for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
  const value=at(column,row);
  if(!(value>0))continue;
  if((row*columns+column)%3===0){const dx=(at(column+1,row)-at(column-1,row))/(2*cellX),dy=(at(column,row-1)-at(column,row+1))/(2*cellY);if(Number.isFinite(dx)&&Number.isFinite(dy))slopes.push(Math.hypot(dx,dy));}
 }
 slopes.sort((a,b)=>a-b);
 const steep=slopes.length?slopes[Math.floor(slopes.length*.9)]:0;
 const raised=steep>0?Math.max(1,Math.min(MAX_RAISE,.84/steep)):1;
 const lightX=-Math.SQRT1_2*Math.SQRT1_2,lightY=Math.SQRT1_2*Math.SQRT1_2,lightZ=Math.SQRT1_2;
 // Height scale: low ground deep navy, uplands steel blue, the highest ground pale.
 const STOPS:Array<[number,[number,number,number]]>=[[0,[40,74,104]],[.38,[66,106,134]],[.72,[136,164,186]],[1,[224,233,240]]];
 const tint=(t:number)=>{for(let index=1;index<STOPS.length;index++){const [to,b]=STOPS[index],[from,a]=STOPS[index-1];if(t<=to){const f=(t-from)/(to-from);return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f];}}return STOPS[STOPS.length-1][1];};
 const pixels=new Uint8ClampedArray(columns*rows*4);
 let water=0,land=0;
 for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
  const value=at(column,row),offset=(row*columns+column)*4;
  let rgb:number[];
  if(Number.isNaN(value))rgb=[13,24,38];
  else if(value<=0){water++;const deep=Math.min(1,-value/2500);rgb=[16-5*deep,38-12*deep,60-16*deep];}
  else{
   land++;
   const dx=(at(column+1,row)-at(column-1,row))/(2*cellX)*raised,dy=(at(column,row-1)-at(column,row+1))/(2*cellY)*raised;
   const nx=Number.isFinite(dx)?-dx:0,ny=Number.isFinite(dy)?-dy:0,length=Math.hypot(nx,ny,1);
   const shade=Math.max(0,(nx*lightX+ny*lightY+lightZ)/length);
   const base=tint(Math.sqrt(Math.min(1,value/TINT_TOP))),light=.5+.72*shade;
   rgb=[base[0]*light,base[1]*light,base[2]*light];
  }
  pixels[offset]=rgb[0];pixels[offset+1]=rgb[1];pixels[offset+2]=rgb[2];pixels[offset+3]=255;
 }
 return {pixels,raised:Math.round(raised*10)/10,water,land};
}

/** Paints the relief, borders, up to four town names (clear of the title and of each other) and the place's mark onto
 * a canvas the size of the card picture. Returns the factor the ground was raised by. */
export function paintPlaceRelief(canvas:HTMLCanvasElement,{grid,place,label,towns,outlines}:{grid:TerrainGrid;place:{lat:number;lng:number};label:string;towns:readonly TownPoint[];outlines:readonly OutlineLines[]}):number{
 const context=canvas.getContext('2d');
 if(!context)return 1;
 const {pixels,raised}=shadeRelief(grid),width=canvas.width,height=canvas.height;
 const source=document.createElement('canvas');source.width=grid.columns;source.height=grid.rows;
 source.getContext('2d')!.putImageData(new ImageData(pixels,grid.columns,grid.rows),0,0);
 context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
 context.drawImage(source,0,0,width,height);
 const x=(lng:number)=>(lng-grid.west)/(grid.east-grid.west)*width,y=(lat:number)=>(grid.north-lat)/(grid.north-grid.south)*height,scale=width/420;
 context.lineJoin='round';
 for(const outline of outlines){
  context.strokeStyle=outline.level==='country'?'rgba(210,228,240,.55)':'rgba(186,210,230,.34)';context.lineWidth=(outline.level==='country'?1.1:.75)*scale;
  for(const line of outline.lines){context.beginPath();line.forEach(([lng,lat],index)=>index?context.lineTo(x(lng),y(lat)):context.moveTo(x(lng),y(lat)));context.stroke();}
 }
 // The mark, and the top-right corner where the card's credit line sits, are kept clear of town names.
 const markX=x(place.lng),markY=y(place.lat),taken:Array<[number,number,number,number]>=[[markX-14*scale,markY-14*scale,markX+14*scale,markY+14*scale],[width*.5,0,width,height*.2]];
 context.font=`500 ${Math.round(10.5*scale)}px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif`;context.textBaseline='middle';
 let named=0;
 for(const town of towns){
  if(named>=4)break;
  const tx=x(town.lng),ty=y(town.lat);
  if(town.label===label||tx<8*scale||tx>width-8*scale||ty<10*scale||ty>height*.56)continue;
  const textWidth=context.measureText(town.label).width,box:[number,number,number,number]=[tx-4*scale,ty-9*scale,tx+8*scale+textWidth,ty+9*scale];
  if(box[2]>width-4*scale||taken.some(other=>box[0]<other[2]&&box[2]>other[0]&&box[1]<other[3]&&box[3]>other[1]))continue;
  taken.push(box);named++;
  context.fillStyle='rgba(176,198,216,.9)';context.beginPath();context.arc(tx,ty,2.4*scale,0,Math.PI*2);context.fill();
  context.lineWidth=3*scale;context.strokeStyle='rgba(5,13,24,.78)';context.strokeText(town.label,tx+6*scale,ty);
  context.fillStyle='rgba(214,228,238,.92)';context.fillText(town.label,tx+6*scale,ty);
 }
 context.lineWidth=1.5*scale;context.strokeStyle='rgba(150,214,236,.35)';context.beginPath();context.arc(markX,markY,11*scale,0,Math.PI*2);context.stroke();
 context.lineWidth=2*scale;context.strokeStyle='rgba(150,214,236,.95)';context.fillStyle='#eef7fb';context.beginPath();context.arc(markX,markY,4.6*scale,0,Math.PI*2);context.fill();context.stroke();
 return raised;
}
