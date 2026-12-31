/** Detect a footer selected in place of a body, including historical cached parses.
 * A real article followed by footer text is not rejected based on a late match. */
export function isPublisherChromeText(value: unknown): boolean {
  const text=String(value||'').replace(/\s+/g,' ').trim();
  const markers=[/got a confidential news tip/i,/sign up for free newsletters/i,/more (?:CNBC|news) delivered to your inbox/i,/more info about our products and services/i,/all rights reserved/i,/data is a real.time snapshot/i,/stock quotes.{0,15}market data/i,/licensing\s*(?:&|and)\s*reprints/i,/advertise with us/i];
  const positions=markers.map(marker=>text.search(marker)).filter(position=>position>=0);
  return positions.length>=3 && Math.min(...positions)<Math.min(200,text.length*.25);
}

/** Programs left in the page: braces, quotes with colons, function calls. A story that quotes a line of code is not one. */
const CODE=/\{\s*"[\w@$-]+"\s*:|\bfunction\s*\(|=>\s*\{|\bvar\s+\w+\s*=|window\.\w+\s*=|^\s*(?:-->|<!--)/;
/** Words cut to their beginning, so that "minister" meets "ministers" in most languages. A script without spaces between
 * its words gives pairs of characters. */
function wordStems(text:string){
  const stems=new Set<string>();
  for(const word of text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]){
    if(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u.test(word)){for(let at=0;at+2<=word.length;at++)stems.add(word.slice(at,at+2));}
    else if(word.length>=5)stems.add(word.slice(0,5));
  }
  return stems;
}
/** The text of another part of the page: its comment rules, a writer's biography, a program, its copyright line
 * (23 Dec 2026: 13 of 249 publishers showed one of these as the story). Only a short text is judged, and only when it has
 * no word at all in common with the headline and the summary: every wrong one had none, every real short one two or more. */
export function isOtherPageText(value:unknown,about:Array<unknown>):boolean {
  const text=String(value||'').replace(/\s+/g,' ').trim(),words=text.split(' ').length;
  if(CODE.test(text.slice(0,400)))return true;
  if(words>=250||text.length>=2_400)return false;
  const known=wordStems(about.map(item=>String(item||'')).join(' '));
  if(known.size<3)return false;
  const found=wordStems(text);
  return ![...known].some(stem=>found.has(stem));
}

/** Publishers send ISO 8601 durations (PT0H0M30S): show 0:30. Anything else is left as received. */
export function readerDuration(value: string): string {
  const match=/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?$/i.exec(value);
  if(!match||!match.slice(1).some(Boolean))return value;
  const total=Number(match[1]||0)*3600+Number(match[2]||0)*60+Number(match[3]||0),two=(n:number)=>String(n).padStart(2,'0');
  const hours=Math.floor(total/3600),minutes=Math.floor(total/60)%60;
  return (hours?hours+':'+two(minutes):String(minutes))+':'+two(total%60);
}
