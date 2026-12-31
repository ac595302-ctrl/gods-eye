import { normalizePlaceName } from '../../../../shared/placePath';
import { countryReference, divisionReference, findDivision, namedFeatures, readCityParents, releaseCityParents, type Division, type ReportedArea } from './registryPaths';
import rawCountries from './gazetteer/countries.json' with {type:'json'};
export type City={id:number;names:string[];lat:number;lng:number;country:string;admin:string;population:number;division?:Division};
export type CityResolution={city:City;evidence:string[];score:number}|{ambiguous:true;conflict?:boolean}|null;
export const normalizePlace = normalizePlaceName;
const countries=rawCountries as Record<string,string>,index=new Map<string,City[]>();
type Row=[number,string[],number,number,string,string,number];
let loading:Promise<void>|undefined;
let lastIndexUse=0;
/** The list as text, 2 MB, from its first reading on. A module is never let go, so its parsed rows are taken out of it and
 * made again from this text after a release (22 Dec 2026). */
let text:Uint8Array|undefined;
async function cityRows():Promise<Row[]>{
 if(text)return JSON.parse(new TextDecoder().decode(text));
 const rows=(await import('./gazetteer/cityCatalog')).default as unknown as Row[];
 if(text)return JSON.parse(new TextDecoder().decode(text)); // Another load took them while this one waited.
 text=new TextEncoder().encode(JSON.stringify(rows));
 return rows.splice(0);
}
/** Load the bundled catalogue once, separately from initial map/shared UI code. */
export function warmSpecificCityIndex(){
 lastIndexUse=Date.now();
 if(loading)return loading;
 const run:Promise<void>=Promise.all([cityRows(),import('./gazetteer/cityCatalog')]).then(([rows, { cityParents }])=>{
  if(loading!==run)return; // Released before it was there.
  const bindParents=readCityParents(cityParents);
  for(const row of rows){
   const [id,names,lat,lng,country,admin,population]=row;
   const city:City={id,names,lat,lng,country,admin,population};
   bindParents(city);
   for(const name of new Set(names.map(normalizePlace))){
    if((name.length<3&&!/\p{Script=Han}|\p{Script=Hangul}/u.test(name))||name.split(' ').length>6)continue;
    const found=index.get(name)||[];found.push(city);index.set(name,found);
   }
  }
 }).catch(error=>{if(loading===run)loading=undefined;throw error;});
 return loading=run;
}
export const specificCityIndexReady=()=>index.size>0;
export const specificCityIndexLastUse=()=>lastIndexUse;
/** Gives the catalogue's memory back: the server after each run of places, the window when World Map closes. */
export function releaseSpecificCityIndex(){index.clear();releaseCityParents();loading=undefined;}
const countryAliases:Record<string,string[]>={US:['united states','usa','united states of america','estados unidos'],GB:['united kingdom','britain','great britain'],ES:['españa'],DE:['deutschland'],FR:['francia'],IT:['italia'],BR:['brasil'],MX:['méxico'],AE:['united arab emirates','uae'],TR:['turkiye','turkey'],NL:['netherlands'],CD:['democratic republic of congo','dr congo','drc'],PS:['palestine','palestinian territory']};
const countryNames=Object.entries(countries).flatMap(([id,name])=>[name,...countryAliases[id]||[]].map(alias=>({id,alias:normalizePlace(alias)}))).sort((a,b)=>b.alias.length-a.alias.length);
/** A country's own name names the country: it can only be a city of that country (Singapore, Luxembourg, Djibouti),
 * never a same-named town abroad ('protests in Albania' was placed in Albania, La Guajira, Colombia; 29 Nov 2026). */
const countryOfName=new Map(countryNames.map(row=>[row.alias,row.id]));
const contains=(text:string,phrase:string)=>(' '+text+' ').includes(' '+phrase+' ');
const commonNames=new Set(['reading','mobile','nice','orange','normal','union','victoria','george','jordan','el paso','surprise','bath','spring','commerce','hope','independence','liberty','san jose','santiago','kingston','tripoli','london','portland','richmond','man','january','february','march','april','may','june','july','august','september','october','november','december',
 // Ordinary English words that are also towns: 'at the same time' is not Same, Tanzania.
 'along','bake','bank','bar','bay','bear','begun','bell','bend','best','bo','bra','brick','bury','bush','butterfly','buy','can','cat','central','clay','cocoa','cognac','coin','come','commonwealth','cove','crystal','date','deal','defiance','delta','dig','dire','dome','drama','eagle','elk','enterprise','fate','federal','fleet','flint','forest','fountain','gap','gay','god','golden','gore','green','highland','hillside','hire','hit','ho','holiday','hook','hub','humble','hurricane','imperial','jam','lens','liberal','lice','mage','magenta','male','manage','mango','marina','mascara','mentor','mile','mine','mission','mocha','mon','moron','moss','most','much','natal','ode','of','oral','overland','pa','pace','panorama','papa','paradise','paramount','parole','pearl','peer','pen','plaque','plantation','plum','plunge','po','police','pop','portage','posse','pout','prosper','punch','republic','retreat','revere','rich','riverside','rye','sake','sale','salt','same','san','sandy','savage','save','say','se','semi','sire','sparks','split','stoke','sue','summit','sunrise','sunset','superior','tame','tank','temple','tequila','terrace','than','time','tire','to','torrent','turbo','un','university','upland','van','vista','wa','walnut','ware','warren','weir','welling','ye','young']);
/** Indexed named-city candidates, gated by local syntax or explicit structured geographic fields.
 * A source's origin, routing tags, bare actor/team names and reference distances do not lock a city. */
const properNounIn=(raw:string,phrase:string,dateline=false)=>{
 const text=raw.normalize('NFKD').replace(/[\u0300-\u036f]/g,'');
 const pattern=phrase.split(' ').map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('[\\s,.-]+');
 const found=[...text.matchAll(new RegExp('(?:^|[^\\p{L}])('+pattern+')(?![\\p{L}])','giu'))];
 // Names the matcher spells differently from the text can't be judged here, so they stay eligible.
 // A word in capitals inside ordinary text is an abbreviation: "at the HUN-REN research centre" is not Hun, Libya (22 Dec 2026).
 // A place line in capitals ("LAGOS, Nigeria") is read as a dateline, and a text all in capitals says nothing about its words.
 const mixed=/\p{Ll}/u.test(text);
 return !found.length||found.some(match=>/^(?:\p{Lu}|\p{Lo})/u.test(match[1])&&(dateline||!mixed||!/^\p{Lu}{2,5}$/u.test(match[1])));
};
export function resolveSpecificCity(input:{title:string;summary?:string;content?:string;metadata?:Record<string,unknown>}):CityResolution{
 lastIndexUse=Date.now();
 const m=input.metadata||{},article=m.article&&typeof m.article==='object'?m.article as Record<string,unknown>:{},geo=m.eventLocation&&typeof m.eventLocation==='object'?m.eventLocation as Record<string,unknown>:m;
 const explicitCity=typeof geo.city==='string'?geo.city:typeof article.city==='string'?article.city:'';
 const explicitCountry=typeof geo.country==='string'?geo.country:typeof article.country==='string'?article.country:'';
 const explicitRegion=typeof geo.state==='string'?geo.state:typeof geo.region==='string'?geo.region:typeof article.state==='string'?article.state:'';
 if(explicitCity&&!index.has(normalizePlace(explicitCity)))return {ambiguous:true};
 const fields=[{label:'city metadata',raw:explicitCity,weight:360},{label:'title',raw:input.title.slice(0,280),weight:145},{label:'summary',raw:(input.summary||'').slice(0,900),weight:75},{label:'content',raw:(input.content||'').slice(0,9000),weight:25}];
 const lockedCountries=explicitCountry?Object.entries(countries).filter(([code,name])=>normalizePlace(explicitCountry)===normalizePlace(name)||explicitCountry.toUpperCase()===code||(countryAliases[code]||[]).includes(normalizePlace(explicitCountry))).map(([code])=>code):[];
 if(explicitCountry&&!lockedCountries.length)return {ambiguous:true};
 const scores=new Map<number,{city:City;score:number;evidence:string[]}>();let ambiguous=false;
 for(const field of fields){const normalized=normalizePlace(field.raw),words=normalized.split(' ');if(!normalized)continue;const seen=new Set<string>();
  for(let i=0;i<words.length;i++)for(let length=1;length<=6&&i+length<=words.length;length++){
   const phrase=words.slice(i,i+length).join(' '),indexed=index.get(phrase);if(!indexed||seen.has(phrase))continue;seen.add(phrase);
   const namedCountry=countryOfName.get(phrase),structuredPhrase=field.label==='city metadata'&&normalizePlace(explicitCity)===phrase;
   // A country and its capital can share a label. Without explicit city
   // evidence this is only a country mention, including Luxembourg.
   if(namedCountry&&!structuredPhrase&&!(words[i-1]==='of'&&words[i-2]==='city'))continue;
   const candidates=namedCountry&&!structuredPhrase?indexed.filter(city=>city.country===namedCountry):indexed;if(!candidates.length)continue;
   const before=words.slice(Math.max(0,i-15),i).join(' '),after=words.slice(i+length,i+length+5).join(' ');
   if(/(?:north|south|east|west)(?:\s+(?:east|west))?\s+(?:of|from)$/.test(before)&&/\b\d+(?:\s+\d+)?\s+(?:km|kilometres?|kilometers?|mi|miles?)\b/.test(before))continue;
   const dateline=i===0&&new RegExp('^\\s*'+phrase.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/ /g,'\\s+')+'\\s*(?:,|:|—|--)','i').test(field.raw.normalize('NFKD').replace(/[\u0300-\u036f]/g,''));
   const local=/\b(?:in|near|at|outside|across|around|through|within|from|into|hit|hits|struck|strikes|floods|flooding|quake|earthquake)\s+(?:the\s+)?(?:city\s+of\s+)?$/.test(before+' ')||/^(?:city|province|region|residents|airport|ferry|seaport|harbou?r|railway|district)\b/.test(after);
   const structured=field.label==='city metadata'&&normalizePlace(explicitCity)===phrase;
   const following = words.slice(i+length,i+length+6);
   // Only nearby words in this field qualify the city. A country elsewhere
   // in the article, publisher or metadata may be unrelated to this mention.
   const directCountry=following.map((_,k)=>countryOfName.get(following.slice(0,following.length-k).join(' '))).find(Boolean);
   const qualified = directCountry ||
    candidates.some(city=>city.admin && (after===normalizePlace(city.admin)||after.startsWith(normalizePlace(city.admin)+' ')));
   const localLanguage=/(?:^| )(?:en|dans|em|bei|à|na|no|в|في|cerca de|près de)$/.test(before);
   if(!structured&&!dateline&&!local&&!localLanguage&&!qualified)continue;
   if(!structured&&/^(?:county|province|prefecture|state|oblast)\b/.test(after))continue;
   if(!structured&&!qualified&&findDivision(phrase,undefined,'region')&&!candidates.some(city=>normalizePlace(city.admin)===phrase))continue;
   // A place name is a proper noun. One that only appears in lowercase here is an ordinary word.
   if(!structured&&!properNounIn(field.raw,phrase,dateline))continue;
   // A locative-looking preposition can introduce an organization, and the
   // generic word 'city' can be part of a club name. These aren't a venue.
   if(!structured&&/^(?:security|technologies|technology|systems|solutions|inc|corp|corporation|ltd|llc|holdings|studios|university|fc|football club|coach|manager|captain|kicker|striker|quarterback|goalkeeper|lakers|dodgers|saint germain)\b/.test(after)){ambiguous=true;continue;}

   // Bare common-word cities need a geographic qualifier, never capitalization alone.
   if(!structured&&(phrase==='guantanamo'&&(/^bay\b/.test(after)||before.endsWith('bahia de'))||phrase==='manchester'&&/^city\b/.test(after)))continue;
   // An outbound destination qualifies the route, never the departure city.
   const qualifierText = after.split(/\b(?:to|towards?|between|via|desde|hacia|vers)\b/, 1)[0].trim();
   const localCountries=lockedCountries.length||directCountry?[]:countryNames.filter(row=>contains(qualifierText,row.alias)||contains(words.slice(Math.max(0,i-5),i).join(' '),row.alias)&&!/\b(?:says|said|president|minister|authority|government|warns|company)\b/.test(before));
   const qualifiers=lockedCountries.length?lockedCountries:directCountry?[directCountry]:[...new Set(localCountries.filter(row=>!localCountries.some(other=>other.alias.length>row.alias.length&&other.alias.includes(row.alias)&&other.id!==row.id)).map(row=>row.id))];
   let eligible=qualifiers.length?candidates.filter(city=>qualifiers.includes(city.country)):candidates;
   if(explicitRegion)eligible=eligible.filter(city=>contains(normalizePlace(city.admin),normalizePlace(explicitRegion)));
   if(!eligible.length){
    if(structured||directCountry||explicitCountry||explicitRegion)return {ambiguous:true,conflict:true};
    continue;
   }
   const regionMatches=eligible.filter(city=>city.admin.length>=4&&normalizePlace(city.admin)!==phrase&&(contains(after,normalizePlace(city.admin))||contains(words.slice(Math.max(0,i-4),i).join(' '),normalizePlace(city.admin))));if(regionMatches.length)eligible=regionMatches;
   // Accent folding must not make the city Malé indistinguishable from the
   // common adjective. A plain spelling still needs an explicit qualifier.
   const accentedCapital=phrase==='male'&&/(?:^|[^\p{L}])malé(?!\p{L})/iu.test(field.raw.normalize('NFC'));
   if(accentedCapital)eligible=eligible.filter(city=>city.country==='MV');
   if(!eligible.length)continue;
   const ranked=[...eligible].sort((a,b)=>b.population-a.population);
   const dominant=ranked.length===1||ranked[0].population>=100000&&ranked[0].population>Math.max(1,ranked[1].population)*15;
   if(!dominant||commonNames.has(phrase)&&!accentedCapital&&!qualifiers.length&&!regionMatches.length&&!structured){ambiguous=true;continue;}
   const city=ranked[0],existing=scores.get(city.id)||{city,score:0,evidence:[]};existing.score+=field.weight+(dateline?45:0)+(structured?100:0)+(qualifiers.length?25:0);existing.evidence.push(city.names[0]+': explicit named-place '+field.label+' (GeoNames '+city.id+')');scores.set(city.id,existing);
  }
 }
 const ranked=[...scores.values()].sort((a,b)=>b.score-a.score);if(ranked.length>1&&ranked[0].score-ranked[1].score<35)return {ambiguous:true};
 return ranked[0]|| (ambiguous?{ambiguous:true}:null);
}
export function cityCountryName(city:City){return countries[city.country]||city.country;}

/** Search the existing shared index for an operator-selected place. This is not
 * article-place inference. Keep only the best few matches while scanning: there
 * is no second catalogue or query-sized list retained between requests. */
export function searchSpecificCities(query:string, limit=16):Array<{city:City;score:number}>{
 lastIndexUse=Date.now();
 const normalized=normalizePlace(query);
 if(normalized.length<2)return [];
 const matches:Array<{city:City;score:number}>=[];
 const max=Math.max(0,Math.min(32,Math.floor(limit)));
 if(!max)return matches;
 for(const [name,cities] of index){
  let score:number;
  let qualifier='';
  if(name===normalized)score=0;
  else if(name.startsWith(normalized))score=1;
  else if(normalized.startsWith(name+' ')){score=0;qualifier=normalized.slice(name.length+1);}
  else continue;
  for(const city of cities){
   if(qualifier){
    const values=[city.admin,city.division?.label||'',city.country,countries[city.country]||'',...(countryAliases[city.country]||[])].map(normalizePlace);
    if(!values.some(value=>value===qualifier||value.startsWith(qualifier)))continue;
   }
   const old=matches.findIndex(item=>item.city.id===city.id);
   if(old>=0){if(matches[old].score<=score)continue;matches.splice(old,1);}
   const item={city,score};
   const at=matches.findIndex(other=>score<other.score||score===other.score&&city.population>other.city.population);
   if(at<0){if(matches.length<max)matches.push(item);}
   else {matches.splice(at,0,item);if(matches.length>max)matches.pop();}
  }
 }
 return matches;
}

/** The same name index serves a direct reference in a headline. Unqualified
 * homonyms and ordinary words cannot acquire registry parents by this path. */
export function unambiguousCity(name: string) {
 const normalized = normalizePlace(name);
 const matches = index.get(normalized);
 if (!matches || matches.length !== 1 || commonNames.has(normalized) || countryOfName.has(normalized)) return;
 return matches[0];
}

export function reportedFeature(input: {title:string; summary?:string; content?:string}) {
 for(const raw of [input.title.slice(0,280),input.summary?.slice(0,900),input.content?.slice(0,8000)]){
  if (!raw) continue;
  const text = normalizePlace(raw);
  const feature = namedFeatures.find(item=>item.names.some(alias=>contains(text,normalizePlace(alias))));
  if (feature) return feature;
 }
}

/** A country's own name points to a country label. Named administrative areas
 * are considered only with local syntax or an explicit administrative suffix.
 * No source, feed category, organization, URL or tag contributes evidence. */
export function reportedArea(input:{title:string;summary?:string;content?:string}):ReportedArea|undefined {
 for (const raw of [input.title.slice(0,280),input.summary?.slice(0,900),input.content?.slice(0,8000)]) {
  if (!raw) continue;
  const words = normalizePlace(raw).split(' ');
  const matches = new Map<string, ReportedArea>();
  for (let i=0; i<words.length; i++) {
   for (let n=Math.min(6,words.length-i); n>0; n--) {
    const phrase = words.slice(i,i+n).join(' ');
    const previous = words[i-1], after = words[i+n];
    if (phrase.length < 3 || phrase === 'georgia' || commonNames.has(phrase) && !['jordan'].includes(phrase)) continue;
    const geoSyntax = /^(?:across|throughout|in|at|near|from|within|hits?|strikes?|struck|en|dans|em|в|في)$/.test(previous);
    const namedDivision = /(?:county|prefecture|province|oblast|district)$/.test(phrase);
    const country = countryOfName.get(phrase);
    if (!country && !namedDivision && !geoSyntax && words.length!==n) continue;
    if (previous==='of' && /^(?:gulf|bay|strait|sea|bank|university)$/.test(words[i-2])) continue;
    if (/^(?:inc|corporation|ltd|university|coach|holdings|airlines|technologies)$/.test(after)) continue;
    const division = !country ? findDivision(phrase,undefined,namedDivision?undefined:'region') : undefined;
    if (!country && !division) continue;
    if (country==='JO' && !geoSyntax || !properNounIn(raw,phrase,phrase==='usa')) continue;
    const area = country ? countryReference(country,countryAliases[country]||[]) : division && divisionReference(division);
    if (!area) continue;
    matches.set(area.placePath[0].id,area);
    i+=n-1;
    break;
   }
  }
  if (matches.size) {
   const candidates = [...matches.values()].filter(area => [...matches.keys()].every(id=>area.placePath.some(step=>step.id===id)));
   return candidates.length===1 ? candidates[0] : undefined;
  }
 }
}
