import * as cheerio from 'cheerio';

/** Only publisher-declared URLs; never guess /feed or a story from a headline. */
export function publisherFeedLinks(html:string,base:string):string[]{
 const $=cheerio.load(html),urls:string[]=[];
 $('link[rel~=alternate]').each((_,node)=>{
  if(!/(?:rss|atom|rdf|xml)/i.test($(node).attr('type')||''))return;
  if(/comment/i.test(($(node).attr('title')||'')+' '+($(node).attr('href')||'')))return;
  try{const url=new URL($(node).attr('href')||'',base);if(/^https?:$/.test(url.protocol)&&url.hostname!=='news.google.com')urls.push(url.href);}catch{}
 });
 $('a[href]').each((_,node)=>{const href=$(node).attr('href')||'';
  if(!/(?:\/feed\/?$|\.rss$|rss\.xml$)/i.test(href))return;
  if(/comment/i.test(href+' '+$(node).text()))return;
  try{const url=new URL(href,base);if(url.hostname.replace(/^www\./,'')===new URL(base).hostname.replace(/^www\./,''))urls.push(url.href);}catch{}
 });
 return [...new Set(urls)].slice(0,3);
}

/** A publisher's structured index can expose public previews without an RSS feed. */
export function publisherIndexItems(html:string,base:string){
 const $=cheerio.load(html),items:any[]=[],seen=new Set<string>();let visited=0;
 function visit(value:any,depth=0){
  if(!value||typeof value!=='object'||depth>8||++visited>1000||items.length>=40)return;
  if(Array.isArray(value)){value.slice(0,80).forEach(item=>visit(item,depth+1));return;}
  const types=[value['@type']].flat();
  if(types.some(type=>['NewsArticle','Article','ReportageNewsArticle','BlogPosting'].includes(type))){
   try{
    const rawUrl=value.url||value.mainEntityOfPage?.['@id']||value['@id'],date=value.datePublished;
    if(typeof rawUrl!=='string'||!rawUrl.trim()||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(date))return;
    if(new Date(date.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==date.slice(0,10))return;
    const url=new URL(rawUrl,base);if(url.href===new URL(base).href)return;
    if(url.hostname.replace(/^www\./,'')!==new URL(base).hostname.replace(/^www\./,'')||url.pathname==='/'||!/^https?:$/.test(url.protocol)||!value.headline||!date||!Number.isFinite(Date.parse(date))||seen.has(url.href))return;
    seen.add(url.href);const image=[value.image].flat()[0];
    items.push({title:String(value.headline).slice(0,500),link:url.href,guid:url.href,pubDate:date,contentSnippet:String(value.description||'').slice(0,1500),image:typeof image==='string'?image:image?.url});
   }catch{}
  }
  for(const key of ['@graph','itemListElement','item','mainEntity','hasPart','blogPost'])visit(value[key],depth+1);
 }
 $('script[type="application/ld+json"]').each((_,node)=>{const raw=$(node).text();if(raw.length>200000)return;try{visit(JSON.parse(raw));}catch{}});
 $('article').slice(0,60).each((_,node)=>{
  const root=$(node),link=root.find('h1 a[href],h2 a[href],h3 a[href]').first(),date=root.find('time[datetime]').first().attr('datetime');
  if(!link.length||!date)return;
  visit({'@type':'NewsArticle',headline:link.text().trim(),url:link.attr('href'),datePublished:date,
   description:root.find('p').first().text().trim(),image:root.find('img').first().attr('src')});
 });
 return items;
}

/** Whether an address lies on the publisher's own site: the same host, a host under it (feeds.example.co.uk for
 * www.example.co.uk), or the site above it (example.co.uk for news.example.co.uk). Never by the last parts of the name:
 * two papers that both end in ".co.uk" are two sites. */
export function onPublisherSite(address:string,publisher:string):boolean{
 const host=(value:string)=>new URL(value).hostname.toLowerCase().replace(/^www\./,'').replace(/\.$/,''),there=host(address),own=host(publisher);
 if(there===own||there.endsWith(`.${own}`))return true;
 // The site above, but not a shared ending: ".co.uk", ".com.au" and ".gov.tm" belong to many.
 const parts=there.split('.');
 return own.endsWith(`.${there}`)&&parts.length>1&&!(parts.length===2&&parts[1].length===2&&(parts[0].length<=3||/^(?:info|news|press|gouv|gob|asso)$/.test(parts[0])));
}

/** The sitemaps a publisher names in its robots.txt, those for news first. Never a guessed path. */
export function publisherSitemaps(robots:string,base:string):string[]{
 const urls:string[]=[];
 for(const line of robots.slice(0,200000).split(/\r?\n/)){
  const named=/^\s*sitemap\s*:\s*(\S+)/i.exec(line);if(!named)continue;
  try{const url=new URL(named[1]);if(url.protocol==='https:'&&onPublisherSite(url.href,base))urls.push(url.href);}catch{}
 }
 return [...new Set(urls)].sort((a,b)=>Number(/news/i.test(new URL(b).pathname))-Number(/news/i.test(new URL(a).pathname)));
}

/** The news sitemaps that a sitemap index lists (not its archives by year or month). */
export function newsSitemapsIn(xml:string,base:string):string[]{
 if(!/<sitemapindex[\s>]/i.test(xml.slice(0,2000)))return[];
 const urls:string[]=[];
 for(const [,raw] of xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)){
  try{const url=new URL(raw.replace(/&amp;/g,'&'),base);if(url.protocol==='https:'&&onPublisherSite(url.href,base)&&/news/i.test(url.pathname)&&!/(?:19|20)\d\d/.test(url.pathname))urls.push(url.href);}catch{}
  if(urls.length===3)break;
 }
 return urls;
}

/** A publisher's news sitemap: the headline, date and address of its reports of the last days, newest first. Publishers
 * offer it for exactly this use, and many local papers offer nothing else. It has no summary, so none is made up. */
export function newsSitemapItems(xml:string){
 const $=cheerio.load(xml,{xmlMode:true}),items:Array<{title:string;link:string;guid:string;pubDate:string;contentSnippet:string;image?:string}>=[],seen=new Set<string>();
 $('url').slice(0,1200).each((_,node)=>{
  const root=$(node),pick=(name:string)=>root.find(name).first().text().trim();
  const link=root.children('loc').first().text().trim(),title=pick('news\\:title'),date=pick('news\\:publication_date'),image=pick('image\\:loc');
  if(!title||!/^https?:\/\//.test(link)||!Number.isFinite(Date.parse(date))||Date.parse(date)>Date.now()+86_400_000||seen.has(link))return;
  seen.add(link);items.push({title:title.slice(0,500),link,guid:link,pubDate:date,contentSnippet:'',...(/^https?:\/\//.test(image)?{image}:{})});
 });
 return items.sort((a,b)=>Date.parse(b.pubDate)-Date.parse(a.pubDate));
}

/** A feed longer than the read limit arrives without its end. Its whole entries are good: it is closed after the last. One
 * space agency's root tag lacks the space between two of its names, which no reader accepts; it is put back. */
export function closeCutFeed(given:string):string{
 const xml=given.replace(/<(?:rss|feed|rdf:RDF)\s[^>]*>/,(tag)=>tag.replace(/"(?=xmlns[:=])/g,'" ')),text=xml.trimEnd(),[root,last]=/<rdf:RDF[\s>]/.test(text.slice(0,3000))?['rdf:RDF','item']:/<feed[\s>]/.test(text.slice(0,3000))?['feed','entry']:['rss','item'];
 if(!new RegExp(`<${root}[\\s>]`).test(text.slice(0,3000))||text.endsWith(`</${root}>`))return xml;
 const end=text.lastIndexOf(`</${last}>`);
 return end<0?xml:text.slice(0,end+last.length+3)+(root==='rss'?'</channel></rss>':`</${root}>`);
}
