/** A map layer computed from a table the operator supplies: one rule, one list. Nothing here guesses
 * a coordinate or a value. A row it can't place or measure is counted and left out of the rule. */
import {layerDataset,type LayerDataset} from './layerDataset';
export type LayerTable={name:string;headers:string[];rows:string[][];truncated:boolean;sample:boolean;inputText?:string;
 /** Set when the table was built from a publisher's dataset rather than supplied by the operator. */
 dataset?:LayerDataset;originalAnswers?:{values:string;places:string};
 /** Set when the table is an Analytics source's retained original: the layer's identity and lineage. */
 analyticsSourceId?:string;
 /** Set when the table is one accepted version of a live dataset (F-407 A4): its identity, version and column IDs, and
  * the place and measure columns from the dataset's confirmed meanings (never guessed from header names). */
 liveDataset?:{datasetId:string;revision:number;latestRevision:number;acceptedAt:string|null;pinned:boolean;total:number;columnIds:string[];columns:LayerColumns;
  /** Points looked up in a places list by an exact code (F-407 B2). */
  placed?:import('../../../platform/datasets/shared/datasetLayer').DatasetLayerPlaced}};
export type LayerColumns={lat:number;lng:number;label:number;numeric:number[];dates:number[];categories:number[]};
export type LayerRule={measure:number;mode:'value'|'age';min?:number;max?:number;filters:{column:number;value:string}[];order:'desc'|'asc';limit?:number};
export type LayerPoint={id:string;label:string;lat:number;lng:number;value:number;tone:number;row:number};
export type LayerResult={toneOf(value:number):number;points:LayerPoint[];matched:number;total:number;unplaced:number;unmeasured:number;values:number[];unit:string;measureName:string};

export const MAX_LAYER_ROWS=50000;
/** Column names read as words on screen. The table itself keeps them unchanged. */
export const plainHeader=(header:string)=>{const text=header.replace(/[_-]+/g,' ').trim();return text.charAt(0).toUpperCase()+text.slice(1);};
const YEAR_MS=365.25*86400000;
const AGE_UNITS={yrs:YEAR_MS,days:86400000,hrs:3600000};
export type AgeUnit=keyof typeof AGE_UNITS;

/** Choose the delimiter from the header outside quoted fields. */
function layerTableDelimiter(body:string){
 const header=body.replace(/^(?:[ \t]*(?:\r\n|\r|\n))+/,'');
 let quoted=false,commas=0,semicolons=0;
 for(const char of header){
  if(char==='"')quoted=!quoted;
  if(quoted)continue;
  if(char==='\r'||char==='\n')break;
  if(char==='\t')return '\t';
  if(char===',')commas++;
  if(char===';')semicolons++;
 }
 return semicolons>commas?';':',';
}

export function parseLayerTable(text:string,name:string,{sample=false}:{sample?:boolean}={}):LayerTable{
 const body=text.replace(/^\uFEFF/,'');
 const delimiter=layerTableDelimiter(body),records:string[][]=[];
 let field='',row:string[]=[],quoted=false,truncated=false;
 const finishRow=()=>{
  row.push(field.trim());
  if(row.some(Boolean)){
   // The first record is the header. A table at the cap is still complete.
   if(records.length===MAX_LAYER_ROWS+1)truncated=true;
   else records.push(row);
  }
  field='';row=[];
 };
 for(let index=0;index<body.length;index+=1){
  const char=body[index];
  if(quoted){
   if(char==='"'&&body[index+1]==='"'){field+='"';index+=1;}
   else if(char==='"')quoted=false;
   else field+=char;
  }else if(char==='"'&&!field)quoted=true;
  else if(char===delimiter){row.push(field.trim());field='';}
  else if(char==='\n'||char==='\r'){
   if(char==='\r'&&body[index+1]==='\n')index+=1;
   finishRow();
   if(truncated)break;
  }else field+=char;
 }
 if(!truncated&&(field||row.length))finishRow();
 const [headers=[],...rows]=records;
 return {name,headers,rows,truncated,sample,inputText:text};
}

const number=(value?:string)=>{
 if(!value)return NaN;
 const clean=value.replace(/[$€£,\s%]/g,'');
 return /^-?\d*\.?\d+$/.test(clean)?Number(clean):NaN;
};
/** Dates and bare years only. A plain number such as a price is never read as a date. */
export function layerDate(value?:string):number{
 if(!value)return NaN;
 const text=value.trim();
 if(/^(?:1[89]|20)\d{2}$/.test(text))return Date.UTC(Number(text),0,1);
 if(!/^\d{4}-\d{1,2}(?:-\d{1,2})?|^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(text))return NaN;
 const time=Date.parse(text);
 return Number.isFinite(time)?time:NaN;
}

export function detectLayerColumns(table:LayerTable):LayerColumns|{problem:string}{
 const names=table.headers.map(header=>header.trim().toLowerCase());
 const lat=names.findIndex(name=>/^(lat|latitude|y)$/.test(name)),lng=names.findIndex(name=>/^(lon|lng|long|longitude|x)$/.test(name));
 if(!table.rows.length)return {problem:'This table has no rows.'};
 if(lat<0||lng<0)return {problem:'It needs columns named latitude and longitude. Places aren\'t guessed from addresses, because a wrong pin looks just as real as a right one.'};
 const sample=table.rows.slice(0,500),share=(column:number,test:(value?:string)=>boolean)=>{
  const filled=sample.map(row=>row[column]).filter(Boolean);
  return filled.length?filled.filter(test).length/filled.length:0;
 };
 const numeric:number[]=[],dates:number[]=[],categories:number[]=[];
 names.forEach((_,column)=>{
  if(column===lat||column===lng)return;
  if(share(column,value=>Number.isFinite(layerDate(value)))>=.8&&/date|year|issued|built|permit|updated|since|last|time|when/.test(names[column]))dates.push(column);
  else if(share(column,value=>Number.isFinite(number(value)))>=.8)numeric.push(column);
  else if(new Set(sample.map(row=>row[column]?.toLowerCase()).filter(Boolean)).size<=Math.max(30,sample.length*.1))categories.push(column);
 });
 const preferred=names.findIndex((name,column)=>column!==lat&&column!==lng&&/name|address|title|site|label|place/.test(name));
 const label=preferred>=0?preferred:names.findIndex((_,column)=>column!==lat&&column!==lng&&!numeric.includes(column)&&!dates.includes(column));
 if(!numeric.length&&!dates.length)return {problem:'It needs at least one column of numbers or dates to measure.'};
 return {lat,lng,label:label<0?lat:label,numeric,dates,categories};
}

/** Age reads in the unit the table's own span calls for: a month-old feed in days, not "0.1 yrs". */
export function layerAgeUnit(table:LayerTable,column:number,now=Date.now()):AgeUnit{
 let oldest=0;
 for(const row of table.rows){const time=layerDate(row[column]);if(Number.isFinite(time))oldest=Math.max(oldest,now-time);}
 return oldest>=2*YEAR_MS?'yrs':oldest>=2*AGE_UNITS.days?'days':'hrs';
}
const ageName=(header:string)=>/^(time|date|when)$/i.test(header.trim())?'Age':`Age of ${plainHeader(header).toLowerCase()}`;

export const defaultLayerRule=(columns:LayerColumns):LayerRule=>columns.dates.length
 ?{measure:columns.dates[0],mode:'age',filters:[],order:'desc'}:{measure:columns.numeric[0],mode:'value',filters:[],order:'desc'};

export function applyLayerRule(table:LayerTable,columns:LayerColumns,rule:LayerRule,now=Date.now()):LayerResult{
 let unplaced=0,unmeasured=0;
 const ageUnit=rule.mode==='age'?layerAgeUnit(table,rule.measure,now):null;
 const measured:LayerPoint[]=[];
 table.rows.forEach((row,index)=>{
  const lat=number(row[columns.lat]),lng=number(row[columns.lng]);
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180){unplaced+=1;return;}
  if(rule.filters.some(filter=>(row[filter.column]||'').toLowerCase()!==filter.value.toLowerCase()))return;
  const time=rule.mode==='age'?layerDate(row[rule.measure]):NaN;
  const value=ageUnit?(Number.isFinite(time)?(now-time)/AGE_UNITS[ageUnit]:NaN):number(row[rule.measure]);
  if(!Number.isFinite(value)){unmeasured+=1;return;}
  measured.push({id:`row-${index}`,label:row[columns.label]||`Row ${index+1}`,lat,lng,value,tone:0,row:index});
 });
 const matched=measured.filter(point=>(rule.min===undefined||point.value>=rule.min)&&(rule.max===undefined||point.value<=rule.max));
 const direction=rule.order==='desc'?-1:1;
 matched.sort((a,b)=>(a.value-b.value)*direction||a.row-b.row);
 const kept=rule.limit?matched.slice(0,rule.limit):matched;
 // Colour is set against the whole table, so a narrow match doesn't paint one year as an extreme.
 let low=Infinity,high=-Infinity;
 for(const point of measured){if(point.value<low)low=point.value;if(point.value>high)high=point.value;}
 const span=Math.max(high-low,1e-9),values=kept.map(point=>point.value);
 // Older reads warm and larger reads cool, the same way round everywhere in the app.
 const toneOf=(value:number)=>{const share=(value-low)/span*2-1;return rule.mode==='age'?-share:share;};
 const points=kept.map(point=>({...point,tone:toneOf(point.value)}));
 return {toneOf,points,matched:kept.length,total:table.rows.length,unplaced,unmeasured,values,unit:ageUnit||'',measureName:ageUnit?ageName(table.headers[rule.measure]):plainHeader(table.headers[rule.measure])};
}

/** Plain requests that map to the rule, with no model involved. Anything else is reported as not
 * understood rather than guessed at. */
export function readLayerRequest(text:string,table:LayerTable,columns:LayerColumns,rule:LayerRule,now=Date.now()):{rule:LayerRule;changes:string[];understood:boolean}{
 const input=text.toLowerCase().trim(),changes:string[]=[];
 let next:LayerRule={...rule,filters:[...rule.filters]};
 if(/^(clear|reset|start over|show everything|show all)\b/.test(input))return {rule:{...defaultLayerRule(columns)},changes:['Rule cleared'],understood:true};
 const headers=table.headers.map(header=>header.toLowerCase()),spoken=input.replace(/[_-]+/g,' ');
 const measureColumn=[...columns.dates,...columns.numeric].find(column=>input.includes(headers[column])||spoken.includes(headers[column].replace(/[_-]+/g,' ')));
 if(measureColumn!==undefined&&measureColumn!==next.measure){next={...next,measure:measureColumn,mode:columns.dates.includes(measureColumn)?'age':'value',min:undefined,max:undefined};changes.push(`Measuring ${plainHeader(table.headers[measureColumn]).toLowerCase()}`);}
 const tableUnit=()=>next.mode==='age'?layerAgeUnit(table,next.measure,now):null;
 const label=()=>{const unit=tableUnit();return unit?` ${unit}`:'';};
 // A spoken unit is converted to the one the table reads in, so "10 days" means ten days anywhere.
 const amount=(digits:string,spoken?:string)=>{
  const value=Number(digits.replace(/,/g,'')),unit=tableUnit();
  if(!unit||!spoken)return value;
  const from=/^y/.test(spoken)?YEAR_MS:/^mo/.test(spoken)?YEAR_MS/12:/^w/.test(spoken)?7*AGE_UNITS.days:/^d/.test(spoken)?AGE_UNITS.days:AGE_UNITS.hrs;
  return value*from/AGE_UNITS[unit];
 };
 const SPOKEN='\\s*(years?|yrs?|months?|weeks?|days?|hours?|hrs?)?';
 const atLeast=input.match(new RegExp(`(?:older than|at least|more than|over|above|greater than|>=?)\\s*\\$?(\\d[\\d,.]*)${SPOKEN}`)),atMost=input.match(new RegExp(`(?:newer than|younger than|at most|less than|under|below|<=?)\\s*\\$?(\\d[\\d,.]*)${SPOKEN}`));
 if(atLeast){next.min=amount(atLeast[1],atLeast[2]);changes.push(`At least ${next.min}${label()}`);}
 if(atMost){next.max=amount(atMost[1],atMost[2]);changes.push(`At most ${next.max}${label()}`);}
 if(/oldest first|highest first|largest first|biggest first|most first/.test(input)){next.order='desc';changes.push(next.mode==='age'?'Oldest first':'Highest first');}
 else if(/newest first|lowest first|smallest first|youngest first/.test(input)){next.order='asc';changes.push(next.mode==='age'?'Newest first':'Lowest first');}
 const limit=input.match(/(?:top|first|limit(?: to)?|tops out at|no more than)\s+(\d[\d,]*)/);
 if(limit){next.limit=Number(limit[1].replace(/,/g,''));changes.push(`Limit ${next.limit}`);}
 for(const column of columns.categories){
  const seen=new Set(table.rows.slice(0,5000).map(row=>row[column]).filter(Boolean));
  const found=[...seen].sort((a,b)=>b.length-a.length).find(value=>value.length>1&&new RegExp(`(?:^|\\b)(?:only|in|where|just)\\b.*\\b${value.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\b`).test(input));
  if(found){next.filters=[...next.filters.filter(filter=>filter.column!==column),{column,value:found}];changes.push(`Only ${found}`);break;}
 }
 return {rule:next,changes,understood:changes.length>0};
}

/** Even-width bins for the spread of what matched. The values are measured; nothing is smoothed. */
export function layerHistogram(values:readonly number[],count=12){
 if(values.length<2)return [];
 let low=Infinity,high=-Infinity;
 for(const value of values){if(value<low)low=value;if(value>high)high=value;}
 if(high<=low)return [];
 const width=(high-low)/count,bins=Array.from({length:count},(_,index)=>({from:low+index*width,to:low+(index+1)*width,count:0}));
 for(const value of values)bins[Math.min(count-1,Math.floor((value-low)/width))].count+=1;
 // Two filled bars say nothing a sentence wouldn't, so there's no chart for them.
 return bins.filter(bin=>bin.count).length<4?[]:bins;
}

/** Where to stand to see every point. Used once, when a table loads, never as the rule changes. */
export function layerView(points:readonly {lat:number;lng:number}[]){
 if(!points.length)return null;
 let south=90,north=-90,west=180,east=-180;
 for(const point of points){south=Math.min(south,point.lat);north=Math.max(north,point.lat);west=Math.min(west,point.lng);east=Math.max(east,point.lng);}
 const lat=(south+north)/2,tall=(north-south)*111000,wide=(east-west)*111000*Math.cos(lat*Math.PI/180);
 return {lat,lng:(west+east)/2,range:Math.min(18_000_000,Math.max(3000,Math.max(tall,wide)*2))};
}

/** How close to go for one row: near enough to see it, far enough to keep its neighbours in a wide table. */
export const layerRowRange=(tableRange:number)=>Math.max(1500,Math.min(400_000,tableRange/20));

export type KeptLayer={title:string;summary:string;measureName:string;unit:string;matched:number;points:LayerPoint[];dataset?:LayerDataset};
/** Retention is independent of the globe's rendering budget. The complete
 * accepted input text includes unmatched, unplaced and unparsed rows too. */
export function computedLayerCapture(table:LayerTable,rule:LayerRule,result:LayerResult,summary:string){
 if(table.sample)throw Error('Example data cannot be retained as research.');
 if(table.inputText===undefined)throw Error('Original table text is unavailable. Attach the table again before keeping it.');
 return {captureVersion:2,title:`${result.matched.toLocaleString()} ${result.matched===1?'place':'places'} from ${table.name}`,summary,
  rule,measure:result.measureName,unit:result.unit,total:result.total,matched:result.matched,unplaced:result.unplaced,unmeasured:result.unmeasured,headers:table.headers,
  input:{name:table.name,text:table.inputText,parsedRows:table.rows.length,parsingLimited:table.truncated},
  points:result.points.map(point=>({label:point.label,lat:point.lat,lng:point.lng,value:point.value,tone:point.tone,row:point.row})),
  pointsKept:result.points.length,source:table.name,
  ...(table.dataset?{dataset:table.dataset,originalAnswers:table.originalAnswers}:{}),
  ...(table.analyticsSourceId?{analyticsSourceId:table.analyticsSourceId}:{}),
  ...(table.liveDataset?{liveDataset:{datasetId:table.liveDataset.datasetId,revision:table.liveDataset.revision}}:{})};
}
/** Reads a kept layer back from its Memory record. What doesn't hold together is dropped, never repaired. */
export function keptLayerFromRecord(source:unknown):KeptLayer|null{
 const root=(source&&typeof source==='object'?source:{}) as Record<string,any>;
 const content=[root.content,root.data?.content,root.data,root].find(item=>item&&typeof item==='object'&&Array.isArray(item.points));
 if(!content)return null;
 const rows=(content.points as unknown[]).filter((row):row is {label:unknown;lat:number;lng:number;value:number;row?:unknown}=>{
  const point=row as Record<string,unknown>;
  return !!point&&typeof point.lat==='number'&&typeof point.lng==='number'&&typeof point.value==='number'&&Number.isFinite(point.value)&&Math.abs(point.lat)<=90&&Math.abs(point.lng)<=180;
 });
 if(!rows.length)return null;
 let low=Infinity,high=-Infinity;
 for(const row of rows){low=Math.min(low,row.value);high=Math.max(high,row.value);}
 const span=Math.max(high-low,1e-9),age=content.rule?.mode==='age',dataset=layerDataset(content.dataset);
 return {...(dataset?{dataset}:{}),title:String(content.title||'Kept layer'),summary:String(content.summary||''),measureName:String(content.measure||'Value'),unit:typeof content.unit==='string'?content.unit:age?'':'',matched:typeof content.matched==='number'?content.matched:rows.length,
  points:rows.map((row,index)=>{const share=(row.value-low)/span*2-1,stored=row as typeof row&{tone?:number};return {id:`kept-${index}`,label:String(row.label||`Row ${index+1}`),lat:row.lat,lng:row.lng,value:row.value,tone:typeof stored.tone==='number'&&Number.isFinite(stored.tone)&&Math.abs(stored.tone)<=1?stored.tone:age?-share:share,row:Number.isSafeInteger(row.row)&&Number(row.row)>=0?Number(row.row):index};})};
}

export function layerCsv(table:LayerTable,points:readonly LayerPoint[],measureName:string){
 const cell=(value:string)=>/[",\n\r]/.test(value)?`"${value.replace(/"/g,'""')}"`:/^[=+\-@]/.test(value)?`'${value}`:value;
 return [[measureName,...table.headers].map(cell).join(','),...points.map(point=>[point.value.toFixed(2),...table.rows[point.row]].map(value=>cell(String(value??''))).join(','))].join('\n');
}

/** Made up for trying the feature, and labelled that way everywhere it shows. It can't be kept. */
export function sampleLayerCsv(){
 let seed=20261101;
 const random=()=>{seed=(seed+0x6D2B79F5)>>>0;let t=seed;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
 const rows=['site,neighborhood,latitude,longitude,last_permit_year,estimated_value'];
 const names=['Sample Heights','Sample Shores','Sample Pines','Sample Bay'];
 for(let index=0;index<900;index+=1){
  const area=Math.floor(random()*names.length);
  rows.push(`Sample site ${index+1},${names[area]},${(27.75+area*.05+random()*.05).toFixed(5)},${(-82.8+random()*.14).toFixed(5)},${1985+Math.floor(random()*random()*41)},${Math.round(180000+random()*620000)}`);
 }
 return rows.join('\n');
}
