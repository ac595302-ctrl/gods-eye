/** Short acronyms require complete words; longer queries allow word prefixes.
 * Shared by catalog discovery and the loaded graph's fast matcher. */
export const searchWords=(value:string):string[]=>value.normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
export function pushWordSearch(clauses:string[],params:unknown[],query:string,columns:string[]){
 const words=[...new Set(searchWords(query))].slice(0,8);if(!words.length){clauses.push('0');return;}
 for(const word of words){
  const expressions=columns.map(column=>{let expression=`lower(coalesce(${column},''))`;for(const c of ['-', '.', ',', ':', ';', '!', '?', '/', '(', ')', '[', ']', '{', '}', '"', "'", '\n', '\r', '\t'])expression=`replace(${expression},'${c.replaceAll("'","''")}',' ')`;return `(' ' || ${expression} || ' ') LIKE ? ESCAPE '!'`;});
  clauses.push('('+expressions.join(' OR ')+')');const escaped=word.replaceAll('!','!!').replaceAll('%','!%').replaceAll('_','!_');params.push(...columns.map(()=>'% '+escaped+(word.length<=2?' %':'%')));
 }
}
