import type {CheerioAPI} from 'cheerio';
import {slideColorTransform} from './intakeSlideColor';
/** Reads only linked, already-bounded local parts. A missing style stays
 * missing; placeholder prompts never become the operator's slide content. */
export function slideTheme(part:string,slide:CheerioAPI,xml:(name:string)=>CheerioAPI|null,relationships:(name:string)=>Map<string,string>){
 const related=(name:string,prefix:string)=>[...relationships(name).values()].find(value=>value.startsWith(prefix));
 const layoutPart=related(part,'ppt/slideLayouts/'),layout=layoutPart?xml(layoutPart):null,masterPart=layoutPart?related(layoutPart,'ppt/slideMasters/'):undefined,master=masterPart?xml(masterPart):null,themePart=masterPart?related(masterPart,'ppt/theme/'):undefined,theme=themePart?xml(themePart):null;
 const palette=new Map<string,string>();theme?.('a\\:clrScheme').children().each((_,node)=>{const item=theme(node),value=item.find('a\\:srgbClr').attr('val')||item.find('a\\:sysClr').attr('lastClr');if(value&&/^[a-f\d]{6}$/i.test(value))palette.set((node as {name:string}).name.split(':').pop()!,value);});
 const mapping=slide('a\\:overrideClrMapping').first().length?slide('a\\:overrideClrMapping').first():layout?.('a\\:overrideClrMapping').first().length?layout('a\\:overrideClrMapping').first():master?.('p\\:clrMap').first();
 const resolvedColor=(selected:any,placeholderColor?:string):string|undefined=>{
  const key=selected.attr('val')||'',tag=selected[0]?.name?.split(':').pop();
  const raw=tag==='srgbClr'?key:tag==='sysClr'?selected.attr('lastClr'):key==='phClr'?placeholderColor?.replace('#',''):palette.get(mapping?.attr(key)||key);
  if(!raw||!/^[a-f\d]{6}$/i.test(raw))return undefined;
  const adjustments=selected.children().toArray().map((node:any)=>({kind:node.name.split(':').pop(),value:Number(node.attribs?.val)}));
  return slideColorTransform(raw,adjustments);
 };
 const color=(node:any,selector:string,placeholderColor?:string)=>{
  const fill=node.find(selector).first(),selected=fill.children('a\\:srgbClr,a\\:schemeClr,a\\:sysClr').first();
  return resolvedColor(selected,placeholderColor);
 };
 const background=(node:any)=>{
  if(node.find('p\\:bgPr > a\\:noFill').length)return 'transparent';
  const direct=color(node,'p\\:bgPr > a\\:solidFill');if(direct)return direct;
  const ref=node.find('p\\:bgRef').first();if(!ref.length)return undefined;const index=Number(ref.attr('idx'));if(index===0||index===1000)return 'transparent';if(!Number.isInteger(index)||index<0||!theme)return undefined;
  const base=resolvedColor(ref.children('a\\:srgbClr,a\\:schemeClr,a\\:sysClr').first());
  const styles=theme(index>1000?'a\\:fmtScheme > a\\:bgFillStyleLst':'a\\:fmtScheme > a\\:fillStyleLst').children(),fill=styles.eq(index>1000?index-1001:index-1);
  return fill.is('a\\:solidFill')?resolvedColor(fill.children('a\\:srgbClr,a\\:schemeClr,a\\:sysClr').first(),base):undefined;
 };
 const placeholder=(item:any)=>{
  const ph=item.find('p\\:ph').first();if(!ph.length)return [];
  const idx=ph.attr('idx')||'0';let type=ph.attr('type');
  const inherited:any[]=[];
  for(const [document,byType] of [[layout,false],[master,true]] as const){if(!document)continue;const candidates=document('p\\:sp').toArray().map(node=>document(node)).filter(shape=>shape.find('p\\:ph').length);const found=byType?(candidates.find(shape=>(shape.find('p\\:ph').attr('type')||'obj')===(type||'obj'))||(type==='ctrTitle'?candidates.find(shape=>shape.find('p\\:ph').attr('type')==='title'):undefined)):candidates.find(shape=>(shape.find('p\\:ph').attr('idx')||'0')===idx);if(found){type=type||found.find('p\\:ph').attr('type');inherited.push(found);}}
  return inherited;
 };
 const paragraphDefaults=(item:any,paragraph:any,inherited:any[])=>{
  const level=Number(paragraph.children('a\\:pPr').attr('lvl')||0);if(!Number.isInteger(level)||level<0||level>8)return [paragraph.children('a\\:pPr')];
  const selector='a\\:lvl'+(level+1)+'pPr',out=[paragraph.children('a\\:pPr')];
  for(const shape of [item,...inherited]){
   out.push(shape.find('p\\:txBody > a\\:lstStyle > '+selector));
   if(shape!==item)out.push(shape.find('p\\:txBody > a\\:p > a\\:pPr').filter((_:number,node:any)=>Number(node.attribs?.lvl||0)===level).first());
  }
  const type=[item,...inherited].map(shape=>shape.find('p\\:ph').attr('type')).find(Boolean),style=type==='title'||type==='ctrTitle'?'titleStyle':type==='body'?'bodyStyle':'otherStyle';
  if(master)out.push(master('p\\:txStyles > p\\:'+style+' > '+selector));
  return out.filter(value=>value.length);
 };
 return {color,background,placeholder,paragraphDefaults,layout,layoutPart,master,masterPart};
}
