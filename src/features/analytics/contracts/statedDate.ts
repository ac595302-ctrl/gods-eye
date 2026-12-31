export type StatedDate={iso:string;text:string;form:'iso'|'month-day-year'|'day-month-year'};
const MONTHS:Record<string,number>={january:1,jan:1,february:2,feb:2,march:3,mar:3,april:4,apr:4,may:5,june:6,jun:6,july:7,jul:7,august:8,aug:8,september:9,sep:9,sept:9,october:10,oct:10,november:11,nov:11,december:12,dec:12};
const WEEKDAYS:Record<string,number>={sunday:0,sun:0,monday:1,mon:1,tuesday:2,tue:2,tues:2,wednesday:3,wed:3,thursday:4,thu:4,thurs:4,friday:5,fri:5,saturday:6,sat:6};
const month='(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\.?';
const weekday='(?:(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|wed|thurs|thu|fri|sat)\\.?,?\\s+)?';
const day='(\\d{1,2})(?:st|nd|rd|th)?';
const MONTH_FIRST=new RegExp(`^${weekday}${month}\\s+${day},?\\s+(\\d{4})$`,'i');
const DAY_FIRST=new RegExp(`^${weekday}(?:the\\s+)?${day}\\s+(?:of\\s+)?${month},?\\s+(\\d{4})$`,'i');
const pad=(value:number,width=2)=>String(value).padStart(width,'0');
function calendarDate(year:number,monthNumber:number,dayNumber:number,weekdayName?:string){
 if(year<1000||year>9999||monthNumber<1||monthNumber>12||dayNumber<1)return null;
 const date=new Date(Date.UTC(year,monthNumber-1,dayNumber));
 if(date.getUTCFullYear()!==year||date.getUTCMonth()!==monthNumber-1||date.getUTCDate()!==dayNumber)return null;
 if(weekdayName&&WEEKDAYS[weekdayName.toLowerCase()]!==date.getUTCDay())return null;
 return `${pad(year,4)}-${pad(monthNumber)}-${pad(dayNumber)}`;
}
/** Resolves a written calendar day without locale guessing; numeric slash/dot dates and partial dates are refused. */
export function resolveStatedDate(raw:string):StatedDate|null{
 const text=raw.trim().replace(/\s+/g,' ');
 if(!text||text.length>80)return null;
 const iso=/^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
 if(iso){const value=calendarDate(Number(iso[1]),Number(iso[2]),Number(iso[3]));return value?{iso:value,text,form:'iso'}:null;}
 const first=MONTH_FIRST.exec(text);
 if(first){const value=calendarDate(Number(first[4]),MONTHS[first[2].toLowerCase()],Number(first[3]),first[1]);return value?{iso:value,text,form:'month-day-year'}:null;}
 const second=DAY_FIRST.exec(text);
 if(second){const value=calendarDate(Number(second[4]),MONTHS[second[3].toLowerCase()],Number(second[2]),second[1]);return value?{iso:value,text,form:'day-month-year'}:null;}
 return null;
}
/** True when `needle` appears in `haystack` without being part of a longer word or number. */
export function occursAsWholeExpression(haystack:string,needle:string){
 if(!needle)return false;
 for(let index=haystack.indexOf(needle);index>=0;index=haystack.indexOf(needle,index+1)){
  const before=haystack[index-1],after=haystack[index+needle.length];
  if((!before||!/[\p{L}\p{N}]/u.test(before))&&(!after||!/[\p{L}\p{N}]/u.test(after)))return true;
 }
 return false;
}

export type DateOptions={language?:'en'|'es'|'fr'|'de'|'it'|'pt';numericOrder?:'reject'|'day-first'|'month-first'};
// Explicit language tables, built once per module instead of per proposal.
const languageTables=new Map<string,{months:Map<string,number>;weekdays:Map<string,number>}>();
function languageNames(language:'es'|'fr'|'de'|'it'|'pt'){
 let cached=languageTables.get(language);if(cached)return cached;
 const names=(kind:'month'|'weekday')=>{const values=new Map<string,number>();for(const length of ['long','short'] as const){const formatter=new Intl.DateTimeFormat(language,{[kind]:length,timeZone:'UTC',calendar:'gregory',numberingSystem:'latn'});for(let index=0;index<(kind==='month'?12:7);index++){const date=kind==='month'?new Date(Date.UTC(2026,index,1)):new Date(Date.UTC(2026,2,1+index));values.set(formatter.format(date).toLocaleLowerCase(language).replace(/\.$/,''),index+(kind==='month'?1:0));}}return values;};
 cached={months:names('month'),weekdays:names('weekday')};
 if(language==='es'){
  cached.months.set('setiembre',9);
  for(const [name,number]of cached.weekdays)cached.weekdays.set(name.normalize('NFD').replace(/\p{M}/gu,''),number);
 }
 if(language==='pt')for(const [name,number]of cached.weekdays)if(name.endsWith('-feira'))cached.weekdays.set(name.slice(0,-6),number);
 languageTables.set(language,cached);return cached;
}
/** Operator-selected calendar convention; never taken from model output or host locale. */
export function resolveSourceDate(raw:string,options:DateOptions={}):StatedDate|null{
 if((options.language||'en')==='en'){const english=resolveStatedDate(raw);if(english)return english;}
 const text=raw.trim().replace(/\s+/g,' '),iso=resolveStatedDate(text);if(iso?.form==='iso')return iso;
 const numeric=/^(\d{1,2})([/.])(\d{1,2})\2(\d{4})$/.exec(text);
 if(numeric&&options.numericOrder&&options.numericOrder!=='reject'){
  const a=Number(numeric[1]),b=Number(numeric[3]),value=calendarDate(Number(numeric[4]),options.numericOrder==='day-first'?b:a,options.numericOrder==='day-first'?a:b);
  return value?{iso:value,text,form:options.numericOrder==='day-first'?'day-month-year':'month-day-year'}:null;
 }
 const language=options.language||'en';if(language==='en'||text.length>80)return null;
 const normalized=text.normalize('NFKC').toLocaleLowerCase(language);
 const {months,weekdays}=languageNames(language);let rest=normalized,statedWeekday:number|undefined;
 for(const [name,number]of [...weekdays].sort((a,b)=>b[0].length-a[0].length))if(rest.startsWith(name)&&/^[.,\s]/.test(rest.slice(name.length))){statedWeekday=number;rest=rest.slice(name.length).replace(/^[.,\s]+/,'');break;}
 if(language==='de'&&statedWeekday!==undefined)rest=rest.replace(/^den\s+/,'');
 if(language==='it')rest=rest.replace(/^(?:l['’]|il\s+)/,'');
 // Ordinal suffixes are language-specific and apply only to the first day.
 // NFKC turns the masculine ordinal indicator (º) into "o".
 if(language==='fr')rest=rest.replace(/^1er(?=\s)/,'1');
 if(language==='es'||language==='pt'||language==='it')rest=rest.replace(/^1\.?o(?=\s)/,'1');
 const match=/^(\d{1,2})\.?\s+(?:de\s+)?(.+?)\.?\s+(?:de\s+)?(\d{4})$/.exec(rest);if(!match)return null;
 const monthNumber=months.get(match[2]),value=monthNumber?calendarDate(Number(match[3]),monthNumber,Number(match[1])):null;
 if(!value||statedWeekday!==undefined&&new Date(value+'T00:00:00Z').getUTCDay()!==statedWeekday)return null;
 return{iso:value,text,form:'day-month-year'};
}
