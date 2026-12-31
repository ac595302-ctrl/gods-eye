/** Local Markdown citation targets use existing host receipts. Formatting only:
 * unknown IDs still reach the validator; fenced/inline code stays untouched. */
function citationGroup(label:string){
  const boundary=label.lastIndexOf(':'),prefix=boundary>=0?label.slice(0,boundary+1)+' ':'';
  let tail=(boundary>=0?label.slice(boundary+1):label).trim();
  // "[C2, indexed excerpt]" (12 Dec 2026): a short wording note after the IDs names the source's form, which the
  // citation chip already shows, so the IDs become chips and the note is not printed as raw text.
  const noted=/^(C\d+(?:\s*(?:[,;]|and|[-–])\s*C?\d+)*)\s*[,;]\s*[A-Za-z][A-Za-z ]{0,38}$/.exec(tail);
  if(noted)tail=noted[1];
  if(!/^C\d+(?:\s*(?:[,;]|and|[-–])\s*C?\d+)*$/.test(tail))return '['+label+']';
  const ids:string[]=[];
  for(const part of tail.split(/\s*(?:[,;]|and)\s*/)){
    const range=/^C(\d+)\s*[-–]\s*C?(\d+)$/.exec(part);
    if(range){const from=Number(range[1]),to=Number(range[2]);if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<1||to<from||to-from>=30)return '['+label+']';for(let i=from;i<=to;i++)ids.push('C'+i);}
    else if(/^C\d+$/.test(part))ids.push(part);else return '['+label+']';
    if(ids.length>30)return '['+label+']';
  }
  return prefix+[...new Set(ids)].map(id=>'['+id+']').join(' ');
}
function proseCitations(text:string){
  return text.replace(/\[([^\]\n]{1,400})\]\((?:#|citation:)?(C\d+)\)/g,(_match,label,id)=>label===id?'['+id+']':label+' ['+id+']')
    .replace(/\[([^\]\n]{1,400})\](?!\()/g,(_match,label)=>citationGroup(label));
}
function visitProse(answer:string,transform:(text:string)=>string){
  let fence:{marker:string;length:number}|null=null;
  return answer.split('\n').map(line=>{
    const edge=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(fence){if(edge&&edge[1][0]===fence.marker&&edge[1].length>=fence.length&&!edge[2].trim())fence=null;return line;}
    if(edge){fence={marker:edge[1][0],length:edge[1].length};return line;}
    return line.split(/(`+[^`]*`+)/g).map((chunk,index)=>index%2?chunk:transform(chunk)).join('');
  }).join('\n');
}
export function normalizeSourceCitationLinks(answer:string){return visitProse(answer,proseCitations);}
export function hasInvalidSourceCitationGroup(answer:string){
  let invalid=false;
  visitProse(answer,text=>{
    for(const match of text.matchAll(/\[([^\]\n]{1,400})\](?!\()/g)){
      const label=match[1],tail=label.slice(label.lastIndexOf(':')+1).trim();
      if(/^C\d+(?:\s*(?:[,;]|and|[-–])\s*C?\d+)+$/.test(tail)&&citationGroup(label)===match[0])invalid=true;
    }
    return text;
  });return invalid;
}
