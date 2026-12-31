import type {Subject} from './client';

/** What a question says by itself, read on this computer with no model: the kind of answer it wants, the day it ends on
 * and the names in it (20 Dec 2026, owner: Predictions was not "easy to use"; a person had to fill in eight fields that
 * the question had already said). What is read here is shown beside the question and can be changed there. */
export type Answer='yesno'|'names'|'number'|'date';

export function answerOf(question:string):Answer{
 const text=question.trim().toLowerCase();
 if(/^(?:by |on |in |from )?(?:when|what (?:day|date|month|year|quarter))\b/.test(text))return 'date';
 if(/^(?:at |to |for |by |in )?how (?:many|much|high|low|large|big|far|long|old|fast|often)\b/.test(text)
  ||/^(?:at )?what (?:will |would |is |was )?(?:be )?(?:the )?(?:[\p{L}\p{N}'’.&-]+ ){0,5}?(?:price|rate|level|share|number|score|percentage|percent|temperature|value|yield|cost|total|margin|revenue|profit|population)\b/u.test(text))return 'number';
 if(/^(?:who|whom|whose|which)\b/.test(text)||/^what (?:team|company|party|country|city|person|candidate|club|side|film|song|state)\b/.test(text))return 'names';
 return 'yesno';
}

const MONTHS=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const MONTH='(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMBERS:Record<string,number>={a:1,an:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twelve:12};
const iso=(year:number,month:number,day:number)=>new Date(Date.UTC(year,month,day)).toISOString().slice(0,10);
const monthEnd=(year:number,month:number)=>iso(year,month+1,0);
const monthOf=(name:string)=>MONTHS.indexOf(name.slice(0,3).toLowerCase());

/** The last day that a question allows, as YYYY-MM-DD, or null when it names none. "By March" is through its last day;
 * "before March" ends the day before it. A day with no year is the next one that comes. */
export function dateInQuestion(question:string,now=new Date()):string|null{
 const text=question.toLowerCase().replace(/[,.?!]/g,' ').replace(/\s+/g,' '),year=now.getFullYear(),month=now.getMonth(),today=iso(year,month,now.getDate());
 const days=(count:number)=>iso(year,month,now.getDate()+count),later=(value:string|null)=>value&&value>today?value:null;
 const back=(value:string)=>iso(Number(value.slice(0,4)),Number(value.slice(5,7))-1,Number(value.slice(8))-1);
 /** The given year, else the next time that this day or month comes. */
 const coming=(make:(year:number)=>string,given?:string)=>given?make(Number(given)):make(year)>today?make(year):make(year+1);
 const exact=/\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);if(exact)return later(exact[0]);
 const day=new RegExp(`\\b(before )?${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?: (\\d{4}))?\\b`).exec(text);
 if(day&&Number(day[3])>=1&&Number(day[3])<=31){const value=coming(at=>iso(at,monthOf(day[2]),Number(day[3])),day[4]);return later(day[1]?back(value):value);}
 const european=new RegExp(`\\b(before )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}(?: (\\d{4}))?\\b`).exec(text);
 if(european&&Number(european[2])>=1&&Number(european[2])<=31){const value=coming(at=>iso(at,monthOf(european[3]),Number(european[2])),european[4]);return later(european[1]?back(value):value);}
 const end=new RegExp(`\\bend of (?:the |this )?(?:${MONTH}(?: (\\d{4}))?|(\\d{4})|(week|month|quarter|year))\\b`).exec(text);
 if(end){
  if(end[1])return later(coming(at=>monthEnd(at,monthOf(end[1])),end[2]));
  if(end[3])return later(`${end[3]}-12-31`);
  return later(end[4]==='week'?days(7-(now.getDay()||7)):end[4]==='month'?monthEnd(year,month):end[4]==='quarter'?monthEnd(year,Math.floor(month/3)*3+2):`${year}-12-31`);
 }
 const inMonth=new RegExp(`\\b(by|before|in|during|until|through|this|next|late|early|mid)[ -]${MONTH}(?: (\\d{4}))?\\b`).exec(text);
 if(inMonth){const at=monthOf(inMonth[2]);return later(inMonth[1]==='before'?back(coming(value=>iso(value,at,1),inMonth[3])):coming(value=>monthEnd(value,at),inMonth[3]));}
 const span=/\b(this|next) (week|month|quarter|year)\b/.exec(text);
 if(span){const on=span[1]==='next'?1:0;return later(span[2]==='week'?days(7-(now.getDay()||7)+7*on):span[2]==='month'?monthEnd(year,month+on):span[2]==='quarter'?monthEnd(year,(Math.floor(month/3)+on)*3+2):`${year+on}-12-31`);}
 const within=/\b(?:in|within|over|for|during) (?:the )?(?:next |coming )?(\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve) (day|week|month|year)s?\b/.exec(text);
 if(within){const count=NUMBERS[within[1]]??Number(within[1]);return later(within[2]==='day'?days(count):within[2]==='week'?days(7*count):within[2]==='month'?iso(year,month+count,now.getDate()):iso(year+count,month,now.getDate()));}
 const inYear=/\b(by|before|in|during|until|through) (20\d{2})\b/.exec(text);
 if(inYear)return later(inYear[1]==='before'?`${Number(inYear[2])-1}-12-31`:`${inYear[2]}-12-31`);
 return /\btomorrow\b/.test(text)?days(1):null;
}

const CAPITAL_BUT_NO_NAME=new Set(('will would could should shall does do did is are was were has have had can may might must the a an and or if by in on at of to for from with before after until when who whom whose which what where why how '
 +'january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday yes no q1 q2 q3 q4 ceo i').split(' '));
// A short month is no name by itself ("Jan 21", "end of Mar"), but it stays at the start of one ("Jan Novak").
const SHORT_MONTH=/^(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)$/i;
/** The names in a question, as it writes them: quoted words, symbols in brackets, and words with capitals. Longest first. */
export function namesInQuestion(question:string):string[]{
 const found:string[]=[],add=(value:string)=>{const name=value.replace(/['’]s$/,'').replace(/^[\s.,'’-]+|[\s.,'’-]+$/g,'');if(name.length>1&&!CAPITAL_BUT_NO_NAME.has(name.toLowerCase())&&!SHORT_MONTH.test(name)&&!found.some(item=>item.toLowerCase()===name.toLowerCase()))found.push(name);};
 for(const quoted of question.matchAll(/[“"]([^”"]{2,80})[”"]/g))add(quoted[1]);
 const plain=question.replace(/\(\$?([A-Z][A-Z.]{0,5})\)/g,(_all,symbol:string)=>{add(symbol);return ', ';})
  // "Netflix, Inc." is one name; "Inc" by itself found every company that has the same legal form.
  .replace(/,(?= (?:Incorporated|Inc|Corporation|Corp|Company|Co|Limited|Ltd|LLC|PLC|plc|N\.V|S\.A|SE|AG)\b)/g,'')
  // A written date is taken out first, so "Netflix Jan 21" leaves "Netflix".
  .replace(/\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? (?=\d)/g,', ');
 for(const run of plain.matchAll(/\$?\p{Lu}[\p{L}\p{N}'’.&-]*(?: (?:(?:of|the|and|for|de|la|von|van|der|bin|al|&) ){0,2}\p{Lu}[\p{L}\p{N}'’.&-]*)*/gu)){
  const words=run[0].replace(/^\$/,'').split(' ');
  while(words.length&&CAPITAL_BUT_NO_NAME.has(words[0].toLowerCase()))words.shift();
  while(words.length&&(CAPITAL_BUT_NO_NAME.has(words[words.length-1].toLowerCase())||words.length>1&&SHORT_MONTH.test(words[words.length-1].replace(/\.$/,''))))words.pop();
  if(!words.length)continue;
  add(words.join(' '));
  // "Netflix and Disney" is one run of capitals and two names.
  if(words.some(word=>word.toLowerCase()==='and'))words.join(' ').split(/ and /i).forEach(add);
 }
 return found.slice(0,5);
}

/** The answers that a question lists itself: "Who will win, Arsenal or Chelsea?" gives both names. */
export function choicesInQuestion(question:string):string[]{
 const name="\\p{Lu}[\\p{L}\\p{N}'’.&-]*(?: \\p{Lu}[\\p{L}\\p{N}'’.&-]*)*",found=new RegExp(`(?:the )?(${name}(?:, (?:the )?${name})*),? or (?:the )?(${name})`,'u').exec(question);
 if(!found)return [];
 const names=[...found[1].split(/, (?:the )?/),found[2]].map(item=>item.replace(/[.,]+$/,'').trim()).filter((item,index,list)=>item.length>1&&!CAPITAL_BUT_NO_NAME.has(item.toLowerCase())&&list.indexOf(item)===index);
 return names.length>1?names.slice(0,7):[];
}

/** A name without its legal form, so that "Netflix" is "Netflix, Inc.": the same name, never a similar one. */
export const nameKey=(name:string)=>name.toLowerCase().replace(/[.,]/g,' ').replace(/['’]s\b/g,'').replace(/\s+/g,' ').trim().replace(/^the /,'').replace(/(?: (?:incorporated|inc|corporation|corp|company|co|limited|ltd|plc|llc|holdings|sa|ag|nv|se))+$/,'').trim();
/** Records with exactly this name. A similar name is never taken by itself; it is only offered. */
export const namedExactly=(name:string,subjects:Subject[])=>{const key=nameKey(name);return key?subjects.filter(item=>!item.blocked&&nameKey(item.label)===key):[];};
/** Of the records that the saved reports are linked to, the one that the question names: in full, or as a whole word of
 * its name ("Trump" for a person the reports already link). The most reported one comes first. */
export function namedInReports<T extends {label:string;articles:string[]}>(question:string,subjects:T[]):T|undefined{
 const asked=` ${nameKey(question.replace(/[^\p{L}\p{N}\s'’.&-]/gu,' '))} `,names=namesInQuestion(question).map(nameKey);
 return [...subjects].sort((a,b)=>b.articles.length-a.articles.length).find(item=>{const key=nameKey(item.label);return key.length>2&&(asked.includes(` ${key} `)||names.some(name=>name.length>2&&` ${key} `.includes(` ${name} `)));});
}
