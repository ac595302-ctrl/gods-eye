export function reportPdfText(text:string){return text.replace(/[\u2010-\u2015]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/\[([^\]]+)\]\(([^)]+)\)/g,'$1 ($2)').replace(/\*\*([^*]+)\*\*/g,'$1').replace(/\*([^*]+)\*/g,'$1').replace(/`([^`]+)`/g,'$1');}
export type ReportPdfBlock={kind:'paragraph';text:string}|{kind:'table';headings:string[];rows:string[][]};
/** Preserve complete cells and paragraphs, instead of exporting Markdown pipes as prose. */
export function reportPdfBlocks(text:string,preserveMarkdown=false):ReportPdfBlock[]{
  const prepare=(value:string)=>preserveMarkdown?value:reportPdfText(value);
  const lines=text.split(/\r?\n/),blocks:ReportPdfBlock[]=[],paragraph:string[]=[];
  const flush=()=>{if(paragraph.length)blocks.push({kind:'paragraph',text:paragraph.join('\n')});paragraph.length=0;};
  const cells=(line:string)=>line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(cell=>prepare(cell.trim()));
  for(let index=0;index<lines.length;index++){
    if(index+1<lines.length&&lines[index].includes('|')&&/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index+1])){
      flush();const headings=cells(lines[index]),rows:string[][]=[];index+=2;
      while(index<lines.length&&lines[index].trim()&&lines[index].includes('|'))rows.push(cells(lines[index++]));index--;
      blocks.push({kind:'table',headings,rows});
    }else if(!lines[index].trim())flush();else paragraph.push(prepare(lines[index]));
  }
  flush();return blocks;
}

/** The height in millimetres that a chapter title needs under it when the chapter starts with a drawing, a view or a photo; 0 when it starts with words. */
export function reportPdfLead(text: string, drawing: (code: string) => number | undefined) {
  const first = /^\s*(?:```(godseye-scene|godseye-ui)\s*\n([\s\S]*?)\n\s*```|!\[[^\]\n]{1,300}\]\()/.exec(text);
  if (!first) return 0;
  if (first[1] === 'godseye-scene') { const height = drawing(first[2]); return height ? height + 28 : 0; }
  return first[1] ? 60 : 125;
}
