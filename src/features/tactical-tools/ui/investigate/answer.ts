import type {ToolId,ToolResult,ToolSection} from '../../contracts/investigate';

export {answerLine} from '../../contracts/answerLine';
/** The marked facts of a result in a few words, so that nobody has to scroll to learn that something is odd. */
export function worthChecking(result:ToolResult):string[]{
 // A message's own list says it; a crypto address says it in the answer.
 if(result.tool==='mail'||result.tool==='wallet'&&/ on the US sanctions list/.test(result.summary))return [];
 // The answer of a security flaw is its severity and whether it is used: there is nothing to add.
 if(result.tool==='flaw')return [];
 const said:string[]=[];
 for(const section of result.sections){
  for(const fact of section.facts||[])if(fact.warn)said.push(`${fact.label}${/^(Is|Are|Has|Have) /.test(fact.value)?'':':'} ${fact.value.charAt(0).toLowerCase()}${fact.value.slice(1)}${/^\d+ days ago$|more than/.test(fact.note||'')?` (${fact.note})`:''}`);
  if(section.id==='ports'){const open=(section.table?.rows||[]).filter(row=>row.warn).map(row=>row.cells[1]);if(open.length)said.push(`${open.length>1?`${open.slice(0,-1).join(', ')} and ${open.at(-1)}`:open[0]} ${open.length>1?'are':'is'} open to the internet`);}
  if(section.id==='sanctions'){const rows=(section.table?.rows||[]).filter(row=>row.warn);if(rows.length)said.push(`${rows.length===1?`“${rows[0].cells[0]}” on the US sanctions list is`:`${rows.length} names on the US sanctions list are`} spelled the same`);}
  if(section.id==='flows'){const rows=(section.table?.rows||[]).filter(row=>row.warn);if(rows.length)said.push(`${rows.length} of the other addresses ${rows.length===1?'is':'are'} on the US sanctions list`);}
 }
 return said;
}
/** Parts that a visual already shows whole, and parts that open the page. The rest follows the visuals. */
const DRAWN:Partial<Record<ToolId,(section:ToolSection)=>boolean>>={
 username:section=>section.id==='found'||section.id==='totals',
 host:section=>section.id==='ports'&&Boolean(section.table?.rows.length),
 company:section=>section.id==='candidates'&&section.note==='Choose one to see who owns it.',
};
const FIRST:Partial<Record<ToolId,string[]>>={domain:['registration','mail','dns','page'],wallet:['wallet'],mail:['flags','message','checks'],company:['sanctions'],spending:['recipient'],nonprofit:['money'],aircraft:['aircraft','now'],flaw:['flaw']};
/** Tables that repeat a drawing row by row start closed: they are for the person who wants every value. */
export const startsClosed=(tool:ToolId,section:ToolSection)=>(tool==='mail'&&section.id==='path'||tool==='wallet'&&section.id==='flows'||tool==='spending'&&section.id==='years')&&Boolean(section.table?.rows.length);
/** What a sender check means stands beside its result, so the list of odd things leaves it out. */
function withoutChecks(section:ToolSection,result:ToolResult):ToolSection[]{
 if(!result.sections.some(item=>item.id==='checks'&&item.facts?.length))return [section];
 const all=section.table?.rows||[],rows=all.filter(row=>!/^(SPF|DKIM|DMARC|ARC|COMPAUTH) /.test(row.cells[0]));
 return rows.length?[{...section,table:{...section.table!,rows}}]:all.length?[]:[section];
}
export function sectionOrder(result:ToolResult):{first:ToolSection[];rest:ToolSection[]}{
 const shown=result.sections.filter(section=>!DRAWN[result.tool]?.(section)).flatMap(section=>result.tool==='mail'&&section.id==='flags'?withoutChecks(section,result):[section]),lead=FIRST[result.tool]||[];
 return {first:lead.flatMap(id=>shown.filter(section=>section.id===id)),rest:shown.filter(section=>!lead.includes(section.id))};
}
/** What to try when a look-up ran well and found nothing. Undefined when there is something to read. */
export function emptyAdvice(result:ToolResult<any>):string|undefined{
 const extra=result.extra||{},has=(id:string)=>result.sections.some(section=>section.id===id);
 if(result.tool==='history'&&!extra.captures?.length)return /\//.test(result.subject)?'The page may have had another address. Try the front page of the site, or a shorter address.':'Check the spelling, or try the address with or without “www”.';
 if(result.tool==='company'&&!extra.candidates?.length&&!extra.tree?.length)return 'Try fewer words, or the name without “Ltd”, “Inc” or “GmbH”. Many small companies are not in this register.';
 if(result.tool==='wallet'&&!extra.transactions&&!extra.flows?.length)return 'Check that the whole address was copied. A new address also has no payments.';
 if(result.tool==='username'&&extra.hits&&!extra.hits.some((hit:{state:string})=>hit.state==='found'))return 'Try another spelling, or all kinds of site.';
 if(result.tool==='domain'&&!has('registration')&&!(result.sections.find(section=>section.id==='dns')?.facts||[]).length&&!result.failed.some(item=>/Registration/.test(item.source)))return 'It may not be registered. Check the spelling.';
 if(result.tool==='spending'&&!result.entities.length)return has('candidates')?'Choose one of the names below.':'Try the legal name, with fewer words. Only companies and organizations that got money from the US government are in this record.';
 if(result.tool==='nonprofit'&&!result.entities.length)return has('candidates')?'Choose one of the names below.':'Try fewer words, or the tax number. Only US nonprofits are in this record; churches often are not.';
 if(result.tool==='aircraft'&&!result.sections.length)return 'Write the letters as they stand on the tail, with the dash if there is one. Military and very new aircraft are often not in the registers.';
 if(result.tool==='flaw'&&!result.sections.length)return /^CVE-/.test(result.subject)?'Check the number. A flaw that is not published yet has no record.':'Try the name of the product alone, without its version.';
 if(result.tool==='shadow'&&!extra.times?.length&&(extra.wanted?.elevation!==undefined||extra.wanted?.azimuth!==undefined))return 'Measure on level ground, use the same unit for both lengths, and check the date.';
 return undefined;
}
