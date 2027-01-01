import { normalizeCanonicalNewsUrl } from './canonical-news/canonicalNewsIdentity';

// This is separate from the expiring Recent list. Keep only opaque IDs and URL
// digests on retry, never article text, private query strings or full URLs.
type Ref = {articleId?:string; url?:string; objectId?:string};
type Marker = Omit<Ref,'url'> & {urlKey?:string};
const queueKey = 'ge.feed.protect.pending.v1';
const pending = new Map<string,Marker>();
const acknowledged = new Set<string>();
let sending = false;
function enqueue(marker:Marker) {
  const key = JSON.stringify(marker);
  if (!acknowledged.has(key)) pending.set(key,marker);
}
function persist() {
  try {
    if (pending.size) window.localStorage.setItem(queueKey,JSON.stringify([...pending.values()],['articleId','objectId','urlKey']));
    else window.localStorage.removeItem(queueKey);
  } catch { /* A full browser store still gets in-memory retries. */ }
}
async function mark(items:readonly Ref[]) {
  for (let start=0;start<items.length;start+=32) {
    await Promise.all(items.slice(start,start+32).map(async ({articleId,url,objectId})=>{
      let urlKey:string|undefined;
      const link = url && normalizeCanonicalNewsUrl(url);
      if (link) {
        try {
          const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(link));
          urlKey = Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
        } catch {
          // No secure context. Use the local server to hash, without persisting the URL.
          enqueue({articleId,objectId,url:link} as Marker);
          return;
        }
      }
      if (articleId || urlKey || objectId) enqueue({articleId,objectId,urlKey});
    }));
    if (pending.size) {
      persist();
      if (!sending) void flush();
    }
  }
}
export function protectArticles(items:readonly Ref[]) {
  if (typeof window !== 'undefined' && window.document) void mark(items);
}
async function flush() {
  sending = true;
  const batch = Array.from(pending).slice(0,32);
  let retry = false;
  try {
    const response = await fetch('/api/world-memory/storage/protect',{method:'POST',credentials:'same-origin',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({items:batch.map(([,ref])=>ref)}),
      keepalive:true,signal:AbortSignal.timeout(10000)});
    if (response.status!==204) throw Error('Protection pending');
    for (const [key] of batch) {
      pending.delete(key);
      if (acknowledged.size>=2048) acknowledged.clear();
      acknowledged.add(key);
    }
    persist();
  } catch { retry = true; }
  if (pending.size && typeof window !== 'undefined') window.setTimeout(flush,retry ? 30000 : 50);
  else sending = false;
}
if (typeof window !== 'undefined' && window.document) {
  try {
    const saved=JSON.parse(window.localStorage.getItem(queueKey)||'[]');
    if (Array.isArray(saved)) for (const {articleId,objectId,urlKey} of saved) enqueue({articleId,objectId,urlKey});
  } catch { /* Private browser storage may be unavailable. */ }
  if (pending.size) void flush();
}
