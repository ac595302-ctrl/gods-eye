/** Record dates preserve supplied precision. Missing/malformed publication
 * dates must not become the time this projection happened to be computed. */
export function recordedNewsDate(value:unknown):string|null{
  if(typeof value==='number'&&Number.isFinite(value)){const date=new Date(value);return Number.isFinite(date.getTime())?date.toISOString():null;}
  if(typeof value!=='string'||!value.trim())return null;
  const raw=value.trim(),parsed=Date.parse(raw);
  if(!Number.isFinite(parsed))return null;
  if(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(raw))return new Date(parsed).toISOString().startsWith(raw)?raw:null;
  // Timed sources need an observed zone; don't silently borrow this device's
  // timezone. Numeric/slash-only dates are ambiguous and remain unspecified.
  if(/\d{1,2}:\d{2}/.test(raw))return /(?:Z|[+-]\d{2}:?\d{2}|GMT|UTC|UT)$/i.test(raw)?new Date(parsed).toISOString():null;
  const month='(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const date=new Date(parsed),year=String(date.getFullYear()).padStart(4,'0'),part=String(date.getMonth()+1).padStart(2,'0');
  if(new RegExp('^'+month+'\\s+\\d{4}$','i').test(raw))return year+'-'+part;
  if(new RegExp('^(?:\\w{3},?\\s+)?(?:\\d{1,2}\\s+'+month+'|'+month+'\\s+\\d{1,2},?)\\s+\\d{4}$','i').test(raw))return year+'-'+part+'-'+String(date.getDate()).padStart(2,'0');
  return null;
}
type DatedPoint={recordDate?:string|null;articleTimestamp?:number;timestamp:number};
const given=(point:DatedPoint)=>point.recordDate!==undefined?point.recordDate:recordedNewsDate(point.articleTimestamp??point.timestamp);
/** A publisher that labels its local time as UTC dates a report hours ahead, so it led every list of what is new
 * (29 Nov 2026: a Manila feed, eight hours). Its true time is unknown, so none is given. */
export function newsPointDateIsAhead(point:DatedPoint,now=Date.now()):boolean{const date=given(point);return Boolean(date)&&Date.parse(date!)>now+10*60_000;}
export function newsPointRecordedDate(point:DatedPoint,now=Date.now()):string|null{
  // New records explicitly mark unknown dates; legacy source times remain a
  // compatibility fallback until the transient projection is re-derived.
  return newsPointDateIsAhead(point,now)?null:given(point);
}
