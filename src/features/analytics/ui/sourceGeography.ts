
/** Which columns of a table source say where each row is, and what it is (owner, 28 Nov 2026: Analytics should "format
 * to this new standard as needed": rows with positions shown on the land like World Map layers in Neural Map). Columns are
 * chosen by their header and checked against their values: a latitude column must hold numbers from -90 to 90 in
 * nearly every filled row, never guessed from position alone. A kind column picks World Map's model for the kind only
 * when its values are that vocabulary (power plant fuels, airport types); otherwise every row is the neutral pin. Light:
 * the points and their models (sourceLandPoints.ts) load only with the land view. */

export type SourceGeography={lat:number;lng:number;label:number|null;kind:number|null;size:number|null;models:'power-plants'|'airports'|null;placed:number;unplaced:number};
export type Cell=string|number|boolean|null|undefined;

const plain=(header:string)=>header.toLowerCase().replace(/[^a-z0-9]+/g,'');
const LAT=new Set(['lat','latitude','latdeg','latitudedeg','latdd','latitudedd','ycoord']),LNG=new Set(['lng','lon','long','longitude','londeg','longitudedeg','londd','longitudedd','xcoord']);
const LABEL=['name','label','title','placename','place','site','facility','plantname','station','city','location'];
const KIND=['primaryfuel','fuel','type','kind','category','class','sector'];
const SIZE=['capacitymw','capacity','size','value','population','deaths','best','count','amount','total'];
const FUELS=new Set(['coal','gas','oil','nuclear','hydro','wind','solar','biomass','waste','storage','geothermal','petcoke','cogeneration','other','wave and tidal']);
const AIRPORTS=new Set(['large_airport','medium_airport','small_airport','heliport','seaplane_base','balloonport']);

export const number=(value:Cell)=>{if(typeof value==='number')return value;if(typeof value!=='string')return NaN;const clean=value.replace(/[,\s]/g,'');return /^-?\d*\.?\d+(e-?\d+)?$/i.test(clean)?Number(clean):NaN;};
export const text=(value:Cell)=>value===null||value===undefined?'':String(value).trim();

export function sourceGeography(headers:readonly string[],rows:ReadonlyArray<ReadonlyArray<Cell>>):SourceGeography|null{
 const names=headers.map(plain);
 const share=(column:number,ok:(value:number)=>boolean)=>{let filled=0,good=0;for(const row of rows){const value=row[column];if(text(value)==='')continue;filled++;if(ok(number(value)))good++;}return filled?good/filled:0;};
 const lat=names.findIndex(name=>LAT.has(name)),lng=names.findIndex(name=>LNG.has(name));
 if(lat<0||lng<0||rows.length<1)return null;
 if(share(lat,value=>Number.isFinite(value)&&Math.abs(value)<=90)<.95||share(lng,value=>Number.isFinite(value)&&Math.abs(value)<=180)<.95)return null;
 const pick=(wanted:readonly string[],test:(column:number)=>boolean)=>{for(const want of wanted){const column=names.indexOf(want);if(column>=0&&column!==lat&&column!==lng&&test(column))return column;}return -1;};
 const numeric=(column:number)=>share(column,Number.isFinite)>=.9,textual=(column:number)=>!numeric(column);
 const label=pick(LABEL,textual),kind=pick(KIND,textual),size=pick(SIZE,numeric);
 let models:SourceGeography['models']=null;
 if(kind>=0){
  const values=rows.map(row=>text(row[kind]).toLowerCase()).filter(Boolean);
  const inSet=(set:Set<string>)=>values.length>0&&values.filter(value=>set.has(value)).length/values.length>=.6;
  models=inSet(FUELS)?'power-plants':inSet(AIRPORTS)?'airports':null;
 }
 let placed=0;for(const row of rows){if(Number.isFinite(number(row[lat]))&&Number.isFinite(number(row[lng])))placed++;}
 return {lat,lng,label:label>=0?label:null,kind:kind>=0?kind:null,size:size>=0?size:null,models,placed,unplaced:rows.length-placed};
}

