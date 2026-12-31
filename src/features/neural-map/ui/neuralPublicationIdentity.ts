import {nodeMetadata} from './neuralGraphSemantics';import type {NeuralGraphModeNode} from './neuralGraphTypes';
const languages=new Set('bg cs da de el en es et fi fr ga hr hu it lt lv mt nl pl pt ro sk sl sv'.split(' '));
/** The ECB publishes explicit language editions with one stable document code
 * in its own language links. Recognize that exact format only; never strip
 * arbitrary path segments, dates, tracking parameters or publisher slugs. */
export function retainedPublicationIdentity(node:NeuralGraphModeNode){
 const metadata=nodeMetadata(node),raw=metadata.url||(metadata.article as {link?:string}|undefined)?.link;if(typeof raw!=='string'||raw.length>4000)return;
 try{
  const url=new URL(raw);if(url.protocol!=='https:'||url.username||url.password||url.port||url.search)return;
  if(url.hostname==='www.ecb.europa.eu'){
   const match=/^(\/press\/pr\/date\/\d{4}\/html\/ecb\.[a-z0-9]+~[a-f0-9]{10})\.([a-z]{2})\.html$/.exec(url.pathname);
   if(match&&languages.has(match[2]))return {key:'ecb:'+match[1],label:'Publisher language editions'};
  }
  // WHO's global language selector retains the exact dated English document
  // slug in each edition. Regional releases and arbitrary locale paths are
  // deliberately excluded; one publisher document is not corroboration.
  if(url.hostname==='www.who.int'){
   const match=/^\/(?:en\/|es\/|fr\/|ar\/|ru\/|zh\/)?news\/item\/((\d{2})-(\d{2})-(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(url.pathname);
   if(!match)return;
   const day=Number(match[2]),month=Number(match[3]),year=Number(match[4]),date=new Date(Date.UTC(year,month-1,day));
   if(year>=1000&&date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day)return {key:'who:'+match[1],label:'Publisher language editions'};
  }
 }catch{return;}
}
