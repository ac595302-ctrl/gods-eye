/** Pasted text that is a table (F-330). Cells copied from a spreadsheet arrive as tab-separated lines; an export
 * pasted as text arrives as comma-separated lines. The text is a table when its first lines split into the same
 * number of cells (two or more) and the first line names every column. Commas inside double quotes are data. The
 * result is only the starting choice: the operator sees it and can keep the text as text. */
export type PastedTableFormat='csv'|'tsv';
const SAMPLE_LINES=50,SAMPLE_BYTES=65536,MAX_HEADER=120;

function commaCells(line:string){
 const cells:string[]=[];let cell='',quoted=false;
 for(let index=0;index<line.length;index++){
  const letter=line[index];
  if(quoted){if(letter==='"'){if(line[index+1]==='"'){cell+='"';index++;}else quoted=false;}else cell+=letter;continue;}
  if(letter==='"'&&!cell.trim()){quoted=true;cell='';continue;}
  if(letter===','){cells.push(cell);cell='';continue;}
  cell+=letter;
 }
 // An open quote at the end of a line means a cell holds a line break; this line-by-line check cannot read that.
 return quoted?null:[...cells,cell];
}

export function pastedTableFormat(text:string):PastedTableFormat|null{
 // Read only the start of a long paste, up to its last whole line, so the check stays quick while typing.
 const head=text.length>SAMPLE_BYTES?text.slice(0,Math.max(0,text.lastIndexOf('\n',SAMPLE_BYTES))):text;
 const lines=head.replace(/^\uFEFF/,'').split(/\r?\n/).filter(line=>line.trim()).slice(0,SAMPLE_LINES);
 if(lines.length<2)return null;
 const readers:Array<[PastedTableFormat,(line:string)=>string[]|null]>=[['tsv',line=>line.split('\t')],['csv',commaCells]];
 for(const [format,read] of readers){
  const rows=lines.map(read);
  if(rows.some(row=>!row))continue;
  const width=rows[0]!.length;
  if(width<2||rows.some(row=>row!.length!==width))continue;
  if(rows[0]!.every(cell=>cell.trim()&&cell.trim().length<=MAX_HEADER))return format;
 }
 return null;
}

/** The file name a pasted source is kept under: the stated name, with the extension its format needs. */
export function pastedSourceName(title:string,format:PastedTableFormat|'text'){
 const extension=format==='text'?'txt':format,fallback=format==='text'?'Research notes':'Pasted table';
 const name=(title.trim()||fallback).replace(/\.(txt|csv|tsv)$/i,'');
 return `${name}.${extension}`;
}
