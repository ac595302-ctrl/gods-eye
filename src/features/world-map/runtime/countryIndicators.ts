import type {LayerTable} from './computedLayer';
import {WORLD_LAYER_CONTRACT,type LayerDataset} from './layerDataset';

/** World Bank country indicators as a map layer. One small read per indicator and one country list; nothing is
 * bundled. A value stays a country figure: it is placed at the capital only so it can be drawn, and the layer says
 * so. A country with no value or no coordinates stays in the table and is counted, never filled in. */
export const COUNTRY_INDICATORS=[
 // `aggregation` follows the hierarchy contract: only a count may ever be summed over sub-regions; ratios, rates and
 // per-person values never are.
 {code:'SP.POP.TOTL',label:'Population',unit:'people',aggregation:'additive'},
 {code:'NY.GDP.PCAP.CD',label:'GDP per person',unit:'current US$',aggregation:'non_additive'},
 {code:'SP.DYN.LE00.IN',label:'Life expectancy at birth',unit:'years',aggregation:'non_additive'},
 {code:'IT.NET.USER.ZS',label:'People using the internet',unit:'% of population',aggregation:'non_additive'},
 {code:'EG.ELC.ACCS.ZS',label:'Access to electricity',unit:'% of population',aggregation:'non_additive'},
 {code:'SL.UEM.TOTL.ZS',label:'Unemployment',unit:'% of labour force',aggregation:'non_additive'},
] as const;
export type CountryIndicator=(typeof COUNTRY_INDICATORS)[number];

export const countryValuesPath=(code:string)=>`/api/world-bank/indicator/${code}`;
export const COUNTRY_PLACES_PATH='/api/world-bank/countries';
/** The publisher addresses behind those two app paths (the World Map fixed proxy reads exactly these). */
export const worldBankIndicatorUrl=(code:string)=>`https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&mrnev=1&per_page=400`;
export const WORLD_BANK_COUNTRIES_URL='https://api.worldbank.org/v2/country?format=json&per_page=400';

const record=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};
/** The World Bank answers [page information, rows]. A second page would mean part of the world is missing. */
function worldBankPage(text:string,what:string){
 let body:unknown;
 try{body=JSON.parse(text);}catch{throw Error(`The World Bank ${what} answer isn't readable.`);}
 const [info,rows]=Array.isArray(body)?body:[];
 if(!Array.isArray(rows)||!rows.length)throw Error(`The World Bank ${what} answer has no rows.`);
 if(Number(record(info).pages)>1)throw Error(`The World Bank ${what} answer is incomplete: it has more than one page.`);
 return {info:record(info),rows:rows.map(record)};
}
const cell=(value:string)=>/[",\n\r]/.test(value)?`"${value.replace(/"/g,'""')}"`:value;

export function countryIndicatorTable(indicator:CountryIndicator,valuesText:string,placesText:string,retrievedAt:string,original:{bytes:number;sha256:string}){
 const values=worldBankPage(valuesText,'indicator'),places=worldBankPage(placesText,'country list');
 const revision=String(values.info.lastupdated||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(revision))throw Error('The World Bank answer has no revision date.');
 // The country list also holds regions and income groups; only countries become places.
 const countries=places.rows.filter(row=>row.id&&String(record(row.region).value||'').trim()!=='Aggregates').sort((a,b)=>String(a.name).localeCompare(String(b.name),'en'));
 const byCode=new Map(values.rows.map(row=>[String(row.countryiso3code||''),row]));
 const years:string[]=[];
 let withValue=0,withoutLocation=0;
 const headers=['country name','code','latitude','longitude',`${indicator.label} (${indicator.unit})`,'reference period','region','income group'];
 const rows=countries.map(country=>{
  const found=byCode.get(String(country.id)),has=typeof found?.value==='number'&&Number.isFinite(found.value);
  const latitude=String(country.latitude||''),longitude=String(country.longitude||'');
  if(has){withValue+=1;if(found!.date)years.push(String(found!.date));}
  if(!latitude||!longitude)withoutLocation+=1;
  return [String(country.name||country.id),String(country.id),latitude,longitude,has?String(found!.value):'',has?String(found!.date||''):'',
   String(record(country.region).value||'').trim(),String(record(country.incomeLevel).value||'').trim()];
 });
 if(!withValue)throw Error('The World Bank answer has no country values.');
 years.sort();
 const dataset:LayerDataset={contract:WORLD_LAYER_CONTRACT,datasetId:`worldbank:${indicator.code}`,revision,publisher:'World Bank',measure:indicator.label,unit:indicator.unit,
  licence:'CC BY 4.0',licenceUrl:'https://datacatalog.worldbank.org/public-licenses',attribution:'World Bank, World Development Indicators',
  sourceUrl:worldBankIndicatorUrl(indicator.code),
  placesSourceUrl:WORLD_BANK_COUNTRIES_URL,retrievedAt,
  observed:{from:years[0]||'',to:years.at(-1)||''},
  geography:{precision:'country',placement:'Drawn at the capital city. The value is for the whole country.'},
  coverage:{places:countries.length,withValue,withoutValue:countries.length-withValue,withoutLocation},original};
 const text=[headers,...rows].map(row=>row.map(cell).join(',')).join('\n')+'\n';
 // The revision is in the name so two kept revisions can be told apart in a list.
 const table:LayerTable={name:`${indicator.label} · World Bank ${revision}`,headers,rows,truncated:false,sample:false,inputText:text,dataset,originalAnswers:{values:valuesText,places:placesText}};
 return {table,dataset,measureHeader:headers[4]};
}

const sha256=async(text:string)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(byte=>byte.toString(16).padStart(2,'0')).join('');

/** Two bounded reads through the app's fixed proxy. The hash and size cover both answers as received. */
export async function readCountryIndicator(indicator:CountryIndicator,signal?:AbortSignal,request:typeof fetch=fetch){
 const read=async(path:string)=>{
  const response=await request(path,{signal});
  if(!response.ok)throw Error(`World Bank answered ${response.status}`);
  return response.text();
 };
 const [values,places]=await Promise.all([read(countryValuesPath(indicator.code)),read(COUNTRY_PLACES_PATH)]);
 const joined=`${values}\n${places}`;
 return countryIndicatorTable(indicator,values,places,new Date().toISOString(),{bytes:new TextEncoder().encode(joined).byteLength,sha256:await sha256(joined)});
}
