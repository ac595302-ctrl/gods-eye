import { canonicalParentPinSchema,sameCanonicalSourceVersions } from '../../../shared/canonicalParentPins';
import { buildUniversalHandoffLaunch, type ResolvedUniversalHandoff } from '../../../shared/universalHandoff';
import { resolveNewsReferences } from '../../../shared/newsReferences';
import {checkedReaderArticle,readerLaunchMode,sameReaderAddress} from './readerLaunchIdentity';

// Its own module (18 Dec 2026): ReaderIntelPanel loads it when a question is asked, so the Reader's first view does
// not carry the handoff code (that view has a 700 KiB route budget).
export interface CanonicalArticleLaunchDeps {
  resolve?: typeof resolveNewsReferences;
  request?: typeof fetch;
}
// Only a public, never-admitted page may take the legacy excerpt route.
// A missing half of a reference, a refusal or a changed edition is final.
export function publicReaderExcerpt(article:unknown,snapshotUrl?:unknown){
  const mode=readerLaunchMode(article);
  const data=article as Record<string,unknown>|null;
  return mode.kind==='public'&&(!data?.sourceType||['article','news','rss'].includes(String(data.sourceType)))&&
    (snapshotUrl===undefined||sameReaderAddress(mode.url,snapshotUrl));
}
export async function canonicalArticleLaunch(article: unknown, signal?: AbortSignal, deps: CanonicalArticleLaunchDeps = {}) {
  const mode=readerLaunchMode(article);
  if(mode.kind!=='exact'||mode.readOnly)return null;
  const resolve=deps.resolve||resolveNewsReferences,request=deps.request||fetch;
  try{
    const [checked]=await resolve([mode.reference],'article-reader',signal,undefined,true);
    const pin=canonicalParentPinSchema.safeParse(checked?.parentPin);
    if(!pin.success||checked.objectId!==pin.data.objectId||!checkedReaderArticle(mode,checked))return null;
    const {objectId,revision:expectedRevision,sources:expectedSources}=pin.data;
    const response = await request('/api/world-memory/handoff', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ version: 1, origin: 'article-reader', intent: 'send', destination: 'intel-search', records: [{ objectId, expectedRevision, expectedSources }] }),
    });
    if (!response.ok) return null;
    const resolved = await response.json() as ResolvedUniversalHandoff;
    signal?.throwIfAborted();
    const item=resolved?.items?.[0];
    if(resolved?.version!==1||resolved.origin!=='article-reader'||resolved.destination!=='intel-search'||
       resolved.intent!=='send'||resolved.items?.length!==1||item?.objectId!==objectId||
       item.revision!==expectedRevision||!sameCanonicalSourceVersions(expectedSources,item.sourceIds))return null;
    return buildUniversalHandoffLaunch(resolved, { title: 'Article Reader' });
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}
