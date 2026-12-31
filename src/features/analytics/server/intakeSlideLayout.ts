import {slideTheme} from './intakeSlideTheme';
import path from 'node:path';import {load} from 'cheerio';
type Entry={name:string;data:Buffer};
const escape=(text:string)=>text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);
/** Bounded local geometry/media projection. Linked theme colors and placeholder geometry are retained; unsupported effects remain disclosed. */
export function slideLayout(entries:Entry[]):string|null{
 const files=new Map(entries.map(e=>[e.name,e.data])),documents=new Map<string,ReturnType<typeof load>>();const xml=(name:string)=>{const cached=documents.get(name);if(cached)return cached;const bytes=files.get(name);if(!bytes)return null;const parsed=load(bytes.toString('utf8'),{xmlMode:true});documents.set(name,parsed);return parsed;};
 const manifest=xml('ppt/presentation.xml');if(!manifest)return null;const width=Number(manifest('p\\:sldSz').attr('cx')),height=Number(manifest('p\\:sldSz').attr('cy'));if(!(width>0&&height>0)||![width,height].every(Number.isFinite))return null;
 const relationships=(part:string)=>{const document=xml(path.posix.join(path.posix.dirname(part),'_rels',path.posix.basename(part)+'.rels')),out=new Map<string,string>();document?.('Relationship').each((_,node)=>{const item=document(node),target=item.attr('Target')||'';if(item.attr('TargetMode')==='External'||/[\\\u0000-\u001f]|^[a-z]+:/i.test(target))return;const name=path.posix.normalize(path.posix.join(path.posix.dirname(part),target));if(files.has(name)&&!name.startsWith('../'))out.set(item.attr('Id')||'',name);});return out;};
 const ordered=relationships('ppt/presentation.xml'),slides=manifest('p\\:sldId').map((_,n)=>ordered.get(manifest(n).attr('r:id')||'')).get().filter(Boolean);let positioned=0;
 const cards=slides.map((part,index)=>{
  const $=xml(part)!;const rels=relationships(part),textFallback:string[]=[];
  const theme=slideTheme(part,$,xml,relationships),color=theme.color;
  const shapes=$('p\\:spTree').children().map((_,node)=>{
   const item=$(node),inherited=theme.placeholder(item),transform=[item,...inherited].map(shape=>shape.find('a\\:xfrm').first()).find(value=>value.length)||item.find('a\\:xfrm').first(),offset=transform.find('a\\:off'),extent=transform.find('a\\:ext'),x=Number(offset.attr('x')),y=Number(offset.attr('y')),w=Number(extent.attr('cx')),h=Number(extent.attr('cy'));
   const paragraphs=item.find('a\\:p').map((_,p)=>$(p).find('a\\:t').map((_,t)=>$(t).text()).get().join('')).get();
   if(!offset.length||!(w>0&&h>0)||![x,y,w,h].every(Number.isFinite)){textFallback.push(...paragraphs);return '';}
   positioned++;const geometry=`left:${x/width*100}%;top:${y/height*100}%;width:${w/width*100}%;height:${h/height*100}%`,background=color(item,'p\\:spPr > a\\:solidFill')||'transparent';
   const image=item.find('a\\:blip').attr('r:embed'),bytes=image?files.get(rels.get(image)||''):undefined;
   if(bytes){const mime=bytes[0]===137&&bytes[1]===80?'image/png':bytes[0]===255&&bytes[1]===216?'image/jpeg':bytes.subarray(0,4).toString()==='GIF8'?'image/gif':bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP'?'image/webp':null;if(mime)return `<img alt="Embedded source image on slide ${index+1}" style="${geometry}" src="data:${mime};base64,${bytes.toString('base64')}">`;}
   const body=item.find('a\\:p').map((_,p)=>{
    const paragraph=$(p),paragraphDefaults=theme.paragraphDefaults(item,paragraph,inherited),align=paragraphDefaults.map(value=>value.attr('algn')).find(Boolean),alignment=align==='ctr'?'center':align==='r'?'right':'left';
    return `<p style="text-align:${alignment}">`+paragraph.find('a\\:r,a\\:fld').map((_,r)=>{
     const run=$(r),properties=run.find('a\\:rPr'),defaults=[properties,...paragraphDefaults.map(value=>value.children('a\\:defRPr'))];
     const attribute=(name:string)=>defaults.map(value=>value.attr(name)).find(value=>value!==undefined),declaredSize=Number(attribute('sz')||1800),size=Number.isFinite(declaredSize)&&declaredSize>0?declaredSize:1800;
     const fill=defaults.map(value=>color(value,'a\\:solidFill')).find(Boolean)||'#17202a';
     return `<span style="font-size:${Math.max(.5,Math.min(15,size/100*12700/width*100))}cqw;color:${fill};font-weight:${attribute('b')==='1'?700:400};font-style:${attribute('i')==='1'?'italic':'normal'}">${escape(run.find('a\\:t').text())}</span>`;
    }).get().join('')+'</p>';
   }).get().join('');
   return `<div class="shape" style="${geometry};background:${background}">${body||'<small>Graphic or empty shape · inspect original for full fidelity</small>'}</div>`;
  }).get().join('');
  const notePart=[...rels.values()].find(name=>name.startsWith('ppt/notesSlides/')),notes=notePart?xml(notePart):null,noteText=notes?notes('a\\:p').map((_,p)=>notes(p).find('a\\:t').map((_,t)=>notes(t).text()).get().join('')).get().filter(Boolean):[];
  const background=[ $('p\\:cSld > p\\:bg'),theme.layout?.('p\\:cSld > p\\:bg'),theme.master?.('p\\:cSld > p\\:bg')].map(value=>value?theme.background(value):undefined).find(Boolean)||'#ffffff';
  return `<section><h2>Slide ${index+1}</h2><div class="slide" style="aspect-ratio:${width}/${height};background:${background}">${shapes}</div>${textFallback.length?`<details><summary>Additional retained text without slide geometry</summary>${textFallback.map(t=>`<p>${escape(t)}</p>`).join('')}</details>`:''}${noteText.length?`<aside><b>Speaker notes</b>${noteText.map(t=>`<p>${escape(t)}</p>`).join('')}</aside>`:''}</section>`;
 }).join('');
 if(!positioned)return null;
 return `<!doctype html><html><head><style>body{margin:0;padding:20px;background:#c5ccd3;color:#17202a;font:13px/1.5 system-ui}section{max-width:1100px;margin:0 auto 24px}h2{font-size:12px;color:#4b5563}.slide{width:min(100%,max(260px,calc((100vh - 180px)*${width/height})));margin-inline:auto;position:relative;container-type:inline-size;background:white;overflow:hidden;box-shadow:0 8px 24px #0002;border-radius:6px}.slide>.shape,.slide>img{position:absolute;box-sizing:border-box}.shape{overflow:hidden;padding:.4%}p{margin:0 0 .25em}img{object-fit:contain}aside,details{margin-top:10px;padding:12px;background:#edf1f4;border-radius:6px}small{font-size:1cqw;color:#64748b}</style></head><body>${cards}</body></html>`;
}
