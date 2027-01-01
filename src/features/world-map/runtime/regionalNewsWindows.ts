import countryNames from './geographic-data/gazetteer/countries.json' with {type:'json'};

const slug=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const countries=new Set(Object.values(countryNames).map(slug));
const subsetTags={oceania:new Set(['oceania','australia','new-zealand','papua-new-guinea','fiji','samoa','solomon-islands','vanuatu','tonga','pacific-islands']),caribbean:new Set(['caribbean','haiti','jamaica','dominican-republic','puerto-rico','cuba','bahamas','barbados','trinidad-and-tobago','grenada','saint-lucia'])};
export type MapNewsSource={id:string;asleep?:boolean|string;url?:string;region?:string;language?:string;tags?:string[]};
/** Diversify source acquisition; source country never becomes article-location evidence. */
export function selectRegionalMapSources(sources:MapNewsSource[],region:string,subset?:keyof typeof subsetTags,limit=80){
 const groups = new Map<string, MapNewsSource[]>();
 const feeds = new Set<string>();
 for (const source of sources) {
  const alsoAsia = region === 'asia' && source.tags?.includes('russia');
  if (source.asleep || (!alsoAsia && source.region !== region) || !source.id || source.id.length > 200) continue;
  const tags = (source.tags || []).map(slug);
  if (subset && !tags.some(tag => subsetTags[subset].has(tag))) continue;
  // Several island desks share one RNZ feed. Spend a single slot on that URL.
  if (source.url && feeds.has(source.url)) continue;
  if (source.url) feeds.add(source.url);
  const country = tags.find(tag => countries.has(tag)) || 'unscoped';
  const bucket = groups.get(country) || [];
  bucket.push(source);
  groups.set(country, bucket);
 }
 // Country round robin within each language tier. Keep local languages in
 // the remaining slots, without crowding English desks out of a short window.
 const selected: string[] = [];
 const countriesInOrder = [...groups.keys()].sort((a,b) => a.localeCompare(b));
 for (const english of [true, false]) {
  const rows = countriesInOrder.map(country => groups.get(country)!
    .filter(source => (source.language === 'en') === english)
    .sort((a,b) => a.id.localeCompare(b.id)));
  for (let depth = 0; selected.length < limit; depth++) {
   let added = false;
   for (const bucket of rows) {
    const source = bucket[depth];
    if (!source || selected.includes(source.id)) continue;
    selected.push(source.id);
    added = true;
    if (selected.length === limit) break;
   }
   if (!added) break;
  }
 }
 return selected;
}

export type MapNewsSubset = keyof typeof subsetTags;
export type MapNewsWindows = { version: 1; windows: { region: string; subset?: MapNewsSubset; ids: string[] }[] };
export const MAP_SOURCE_COUNT=32;

/** Just the IDs used by the map. Source profiles, URLs and article data stay with the Feed.
 * Keep subset selection independent so a small island publication still gets a turn. */
export function regionalNewsWindows(sources:MapNewsSource[]):MapNewsWindows{
 const byRegion=new Map<string,MapNewsSource[]>();
 for(const source of sources){
  if(!source.region || source.asleep)continue;
  const group=byRegion.get(source.region)??[];
  group.push(source);
  byRegion.set(source.region,group);
  if (source.region !== 'asia' && source.tags?.includes('russia')) {
   const asian = byRegion.get('asia') ?? [];
   asian.push(source);
   byRegion.set('asia', asian);
  }
 }
 const windows:MapNewsWindows['windows']=[];
 for(const [region,group] of byRegion){
  for(const subset of [undefined,'caribbean','oceania'] as const){
   const ids=selectRegionalMapSources(group,region,subset,MAP_SOURCE_COUNT);
   if(ids.length)windows.push({region,subset,ids});
  }
 }
 return {version:1,windows};
}
