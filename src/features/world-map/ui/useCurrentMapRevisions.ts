import { useEffect, useMemo, useState } from 'react';
import type { Article } from '../../../store/useNewsStore';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';

type Copy = { canonicalArticleId?: string; canonicalRevisionId?: string };
const isNews = (row: Copy) => !!row.canonicalArticleId && /^news_article_[0-9a-f]{24}$/.test(row.canonicalArticleId);
const edition = (row: Copy) => row.canonicalRevisionId && /^news_revision_[0-9a-f]{24}$/.test(row.canonicalRevisionId) ? row.canonicalRevisionId : undefined;
const limit = 2400;
type Confirmation = {epoch:number; key:string; accepted:Map<string,string>; failed?:boolean};

/** The local, already-authorised map page is the fast path. Other copies (e.g. a morning
 * Command Center card that survives until the afternoon) need their own exact edition
 * check. Never ask the placement endpoint to adjudicate whether a record still exists. */
export function useCurrentMapRevisions(news: Article[], sports: Article[], custom: NewsGeoPoint[], current: Article[],
  epoch: number, shown: boolean) {
  const receipt = useMemo(() => {
    const map = new Map<string, Article>();
    for (const article of current) if (isNews(article) && edition(article)) map.set(article.canonicalArticleId!,article);
    return map;
  }, [current]);
  const key = useMemo(() => {
    const ids = new Set<string>();
    for (const rows of [news, sports, custom]) for (const item of rows) {
      if (ids.size >= limit) break;
      if (!isNews(item) || receipt.has(item.canonicalArticleId!)) continue;
      const id = edition(item);
      if (id) ids.add(id);
    }
    return [...ids].join(',');
  },[news,sports,custom,receipt]);
  const [check,setCheck]=useState<Confirmation>();
  useEffect(() => {
    if (!key) { setCheck(undefined); return; }
    if (!shown) return;
    const request=new AbortController();
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(14_000)]);
    const timer=window.setTimeout(async () => {
      const accepted=new Map<string,string>();
      try {
        const response=await fetch('/api/world-map/current-editions',{method:'POST',body:JSON.stringify({revisionIds:key.split(',')}),
          headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',redirect:'error',signal});
        if (!response.ok) throw Error();
        const reply=await response.json();
        if (reply?.version!==1 || !Array.isArray(reply.editions) || reply.editions.length>limit) throw Error();
        for (const row of reply.editions) accepted.set(row.revisionId,row.articleId);
        // The recheck is mandatory. An identical answer need not rebuild
        // all source arrays, article placement requests and map markers.
        if (!request.signal.aborted) setCheck(previous => {
          if (previous && !previous.failed && previous.epoch === epoch && previous.key === key &&
              previous.accepted.size === accepted.size &&
              [...accepted].every(([revision,article]) => previous.accepted.get(revision) === article)) return previous;
          return {epoch,key,accepted};
        });
      } catch {
        if (!request.signal.aborted) setCheck({epoch,key,accepted:new Map(),failed:true});
      }
    },32);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [epoch,shown,key]);
  return useMemo(() => {
    const approved = check?.epoch===epoch ? check.accepted : undefined;
    const permitted = (item: Copy) => !isNews(item) || !!edition(item) &&
      (receipt.get(item.canonicalArticleId!)?.canonicalRevisionId === item.canonicalRevisionId ||
        (!receipt.has(item.canonicalArticleId!) && approved?.get(item.canonicalRevisionId!)===item.canonicalArticleId));
    const select = (items:Article[]) => items.flatMap(item => {
      const authoritative = item.canonicalArticleId && receipt.get(item.canonicalArticleId);
      return authoritative ? [authoritative] : permitted(item) ? [item] : [];
    });
    const checking = !!key && (check?.key!==key || check.epoch!==epoch);
    return {news:select(news),sports:select(sports),custom:custom.filter(permitted),checking,failed:!!key && !checking && !!check?.failed};
  }, [news,sports,custom,receipt,epoch,key,check]);
}
