/** Choose up to three independent, evidenced display concepts. A high-ranked
 * broad parent must not block two supported children and leave a spare slot.
 * Admission and alias resolution remain in canonicalArticleTopics. */
export function selectArticleTopicDisplay<T extends {assignment:{id:string;facet:string};score:number}>(
  candidates:readonly T[],isAncestor:(ancestor:string,descendant:string)=>boolean,
):T[] {
  const pool=candidates.slice(0,24);
  let best:T[]=[],bestScore=-Infinity;
  const consider=(rows:T[])=>{
    const score=rows.reduce((sum,row)=>sum+row.score,0)+new Set(rows.map(row=>row.assignment.facet)).size*18;
    if(rows.length>best.length||rows.length===best.length&&score>bestScore){best=rows;bestScore=score;}
  };
  const compatible=(a:T,b:T)=>a.assignment.id!==b.assignment.id&&!isAncestor(a.assignment.id,b.assignment.id)&&!isAncestor(b.assignment.id,a.assignment.id);
  for(let a=0;a<pool.length;a++){
    consider([pool[a]]);
    for(let b=a+1;b<pool.length;b++){
      if(!compatible(pool[a],pool[b]))continue;
      consider([pool[a],pool[b]]);
      for(let c=b+1;c<pool.length;c++)if(compatible(pool[a],pool[c])&&compatible(pool[b],pool[c]))consider([pool[a],pool[b],pool[c]]);
    }
  }
  return best;
}
