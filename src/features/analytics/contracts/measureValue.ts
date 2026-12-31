/** What a workbook says about a numeric cell. `marker` is the literal currency text, never an inferred ISO code. */
export type CellNumberFormat={kind:'number'|'currency'|'percent'|'date';marker?:string;date1904?:true};
export type CellValueType='number'|'text'|'boolean'|'error'|'date';

/** Display only: receipts and calculations keep the stored value. */
export function displayStoredCell(text:string,valueType?:CellValueType,format?:CellNumberFormat){
 if(valueType!=='number'||!format)return text;const value=Number(text);if(!Number.isFinite(value))return text;
 if(format.kind==='percent')return String(Number((value*100).toPrecision(15)))+'%';
 if(format.kind==='currency')return (format.marker||'¤')+' '+text;
 if(format.kind==='date'){
  if(value<0||value>2958465-(format.date1904?1462:0))return text;
  // Excel's 1900 system includes a fictitious leap day. Never present its serial
  // as a real calendar date, and compensate only for days before that boundary.
  if(!format.date1904&&Math.floor(value)===60)return text+' (Excel 1900-02-29; not a calendar date)';
  const days=value+(format.date1904?1462:value<60?1:0);
  const iso=new Date(Math.round(days*86400000)+Date.UTC(1899,11,30)).toISOString();
  return Number.isInteger(value)?iso.slice(0,10):iso.slice(0,16).replace('T',' ');
 }
 return text;
}

const CURRENCY_SYMBOLS='$€£¥₹₩₽₺₪฿₫₦₱₴₲₵₡₭₮₸₼₾';
const symbolPattern=new RegExp('['+CURRENCY_SYMBOLS.replace('$','\\$')+']');
// Built-in ids whose rendering is fixed by the spreadsheet application, not stored in the file (ECMA-376 §18.8.30).
const BUILTIN_DATE=new Set([14,15,16,17,18,19,20,21,22,27,28,29,30,31,32,33,34,35,36,45,46,47,50,51,52,53,54,55,56,57,58]);
const BUILTIN_PERCENT=new Set([9,10]);
const BUILTIN_CURRENCY=new Set([5,6,7,8,42,44]);
const BUILTIN_NUMBER=new Set([1,2,3,4,11,12,13,37,38,39,40,41,43,48]);

/** Classifies a numeric cell's display format. General and text formats return undefined. */
export function classifySpreadsheetFormat(numFmtId:number,code?:string):CellNumberFormat|undefined{
 if(code===undefined){
  if(BUILTIN_DATE.has(numFmtId))return {kind:'date'};
  if(BUILTIN_PERCENT.has(numFmtId))return {kind:'percent'};
  // The symbol for built-in currency formats comes from the reader's locale; the workbook does not record it.
  if(BUILTIN_CURRENCY.has(numFmtId))return {kind:'currency'};
  if(BUILTIN_NUMBER.has(numFmtId))return {kind:'number'};
  return;
 }
 const raw=code.slice(0,255);if(!raw.trim()||/^general$/i.test(raw.trim())||raw.trim()==='@')return;
 let marker:string|undefined;
 const bracket=/\[\$([^\]-]*)(?:-[0-9A-Fa-f]+)?\]/.exec(raw);if(bracket&&bracket[1].trim())marker=bracket[1].trim().slice(0,8);
 if(!marker){const quoted=[...raw.matchAll(/"([^"]*)"/g)].map(match=>match[1]).find(text=>symbolPattern.test(text)||/^[A-Z]{3}$/.test(text.trim()));if(quoted)marker=quoted.trim().slice(0,8);}
 // Remove literals, escapes, colors/conditions and locale tags before reading tokens.
 const first=raw.split(';')[0].replace(/"[^"]*"/g,'').replace(/\\./g,'');
 if(/\[[hms]+\]/i.test(first))return {kind:'date'};
 const bare=first.replace(/\[(?:\$[^\]]*|[A-Za-z]+\d*|[<>=][^\]]*)\]/g,'').replace(/General/gi,'').replace(/_.|\*./g,'');
 if(!marker){const symbol=bare.match(symbolPattern)?.[0]||raw.replace(/"[^"]*"/g,'').match(/\\([^\s])/)?.[1];if(symbol&&symbolPattern.test(symbol))marker=symbol;}
 if(/[dmyhs]|AM\/PM|A\/P/i.test(bare.replace(/E[+-]/gi,'')))return {kind:'date'};
 if(bare.includes('%'))return {kind:'percent'};
 if(marker)return {kind:'currency',marker};
 return /[0#?]/.test(bare)?{kind:'number'}:undefined;
}

export type ParsedMeasure={value:number;marker?:string;percent:boolean};

/**
 * Parses an operator-declared formatted number. Grouping must be regular (1,234,567 or 1.234.567),
 * accounting parentheses mean negative, and percent text is returned as a fraction (5% → 0.05).
 */
export function parseFormattedNumber(input:string,decimal:'.'|','):ParsedMeasure|undefined{
 let text=input.normalize('NFKC').trim().replace(/[\u00a0\u202f]/g,' ');if(!text||text.length>64)return;
 let negative=false,marker:string|undefined,percent=false;
 if(/^\(.*\)$/.test(text)){negative=true;text=text.slice(1,-1).trim();}
 if(text.endsWith('%')){percent=true;text=text.slice(0,-1).trim();}
 const sign=()=>{if(/^[-−]/.test(text)){if(negative)return false;negative=true;text=text.slice(1).trim();}else if(text.startsWith('+'))text=text.slice(1).trim();return true;};
 if(!sign())return;
 const lead=new RegExp('^(?:([A-Z]{3})\\s?|((?:[A-Z]{1,3})?['+CURRENCY_SYMBOLS.replace('$','\\$')+'])\\s?)').exec(text);
 if(lead){marker=lead[1]||lead[2];text=text.slice(lead[0].length).trim();if(!sign())return;}
 const trail=new RegExp('\\s?(?:([A-Z]{3})|(['+CURRENCY_SYMBOLS.replace('$','\\$')+']))$').exec(text);
 if(trail){if(marker)return;marker=trail[1]||trail[2];text=text.slice(0,trail.index).trim();}
 if(marker&&percent)return;
 const group=decimal==='.'?'[, ]':'[. ]',dec=decimal==='.'?'\\.':',';
 const shape=new RegExp('^(?:\\d{1,3}(?:('+group+')\\d{3})?(?:\\1\\d{3})*|\\d+)(?:'+dec+'\\d+)?$');
 if(!shape.test(text))return;
 const canonical=text.replace(new RegExp(group,'g'),'').replace(decimal,'.');
 let value=Number(canonical);if(!Number.isFinite(value))return;
 if(negative)value=-value;if(percent)value=value/100;
 return {value,...(marker?{marker}:{}),percent};
}

/** At most four decimals on screen; the receipt and its exports keep the exact value. */
const shown=(value:number)=>Number.isInteger(value)||!Number.isFinite(value)?String(value):String(Math.abs(value)>=.001?Number(value.toFixed(4)):Number(value.toPrecision(4)));
export function formatMeasure(value:number,measure?:{kind:'number'|'currency'|'percent';marker?:string}){
 if(!measure||measure.kind==='number')return shown(value);
 if(measure.kind==='percent')return shown(Number((value*100).toPrecision(15)))+'%';
 return (measure.marker?measure.marker+' ':'')+shown(value)+(measure.marker?'':' (locale currency; symbol not stored in the workbook)');
}
