export type ArticleRevisionRow={id:string;revision:number;title:string;summaryLength:number;contentLength:number;publishedAt:string|null;retainedAt:string};
export type ArticleRevisionChange=ArticleRevisionRow&{changes:string[]};

/** What differs between retained versions of one report. Retrieval can also change text, so this
 * reports a difference in what was retained, never that the publisher corrected anything. */
export function describeArticleRevisions(rows:ArticleRevisionRow[]):ArticleRevisionChange[]{
 return rows.map((row,index)=>{
  const before=rows[index-1];
  if(!before)return {...row,changes:['First retained version']};
  const changes:string[]=[];
  if(row.title!==before.title)changes.push('Headline changed');
  if(row.publishedAt!==before.publishedAt)changes.push('Published date changed');
  const delta=row.contentLength-before.contentLength;
  if(delta)changes.push(`Text ${delta>0?'grew':'shrank'} by ${Math.abs(delta).toLocaleString()} characters`);
  else if(row.summaryLength!==before.summaryLength)changes.push('Summary changed');
  return {...row,changes:changes.length?changes:['Text changed, same length']};
 });
}
