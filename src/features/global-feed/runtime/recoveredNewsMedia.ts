import type {Article, useNewsStore} from '../../../store/useNewsStore';

type PublicReadCache = Pick<typeof useNewsStore, 'setState'>;
let cache: PublicReadCache | undefined;

/** The store opts in on first use. A Files thumbnail must not bootstrap a separate
 * news cache, load its classifier or read storage. Memory owns the durable image. */
export function registerNewsPhotoCache(store: PublicReadCache) {
  cache = store;
}

/** Patch public read caches only. Recovery never admits/revises canonical Memory. */
export function retainRecoveredNewsMedia(rows:Array<{id:string;image:string;revision?:string}>){
  if (!cache || !rows.length) return;
  const images=new Map(rows.filter(row=>row.image).slice(0,8).map(row=>[row.id,row]));
  if(!images.size)return;
  const patch=(articles:Article[])=>{
    let changed=false;const result=articles.map(article=>{const row=images.get(article.canonicalArticleId||article.id);
      if(!row||article.image===row.image||row.revision!==article.canonicalRevisionId)return article;
      changed=true;return {...article,image:row.image};});
    return changed?result:articles;
  };
  cache.setState(state=>{
    let globalNews=state.globalNews,globalFeedPages=state.globalFeedPages;
    for(const [key,articles] of Object.entries(state.globalNews)){
      const next=patch(articles);
      if(next!==articles)globalNews={...globalNews,[key]:next};
    }
    for(const [key,entry] of Object.entries(state.globalFeedPages)){
      let pages=entry.pages;
      for(const [page,articles] of Object.entries(entry.pages)){
        const next=patch(articles);
        if(next!==articles)pages={...pages,[page]:next};
      }
      if(pages!==entry.pages)globalFeedPages={...globalFeedPages,[key]:{...entry,pages}};
    }
    const commandCenterNews=patch(state.commandCenterNews);
    return commandCenterNews===state.commandCenterNews&&globalNews===state.globalNews&&globalFeedPages===state.globalFeedPages?state:{globalNews,globalFeedPages,commandCenterNews};
  });
}
