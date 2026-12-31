import { MARKET_READ_ENDPOINT, MARKET_READ_MAX_BYTES } from "../../shared/retentionScope";
import { stableHash } from "../../../../utils/stableHash";
const supported = MARKET_READ_ENDPOINT;
const seen = new Set<string>(),
  queue = new Map<string, { endpoint: string; data: unknown; bytes: number }>(),
  receipts = new Map<string, RetainedMarketRead>();
/** Where one retained read lives: its content-addressed source and the record it revised. */
export type RetainedMarketRead = { endpoint:string; sourceId:string; snapshotId:string; snapshotRevision:number;
  sourceVersion:string; sourceGeneration:number; policyRevision:string };
/** The identity of one read: the same endpoint and response give the same key. */
export const marketReadKey = (endpoint: string, data: unknown) => stableHash({ endpoint, data });
/** The retained source of a read made in this session, when it was retained (F-015). Bounded like `seen`. */
export const retainedMarketReadReceipt = (key: string) => receipts.get(key);
function noteReceipt(key: string, endpoint: string, body: unknown) {
  const value=body as (RetainedMarketRead & {current?:boolean;complete?:boolean})|null;
  const digest=(v:unknown)=>typeof v==='string'&&/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/.test(v);
  if(value?.complete!==true||value.current!==true||
    typeof value.sourceId!=='string'||!/^market-source:[a-zA-Z0-9._:-]{1,260}$/.test(value.sourceId)||
    typeof value.snapshotId!=='string'||!value.snapshotId.trim()||value.snapshotId.length>180||
    !Number.isSafeInteger(value.snapshotRevision)||value.snapshotRevision<0||
    !Number.isSafeInteger(value.sourceGeneration)||value.sourceGeneration<0||
    !digest(value.sourceVersion)||!digest(value.policyRevision)){
    seen.delete(key);receipts.delete(key);return;
  }
  if (receipts.size >= 120) receipts.delete(receipts.keys().next().value!);
  const receipt={ endpoint, sourceId:value.sourceId, snapshotId:value.snapshotId, snapshotRevision:value.snapshotRevision,
    sourceVersion:value.sourceVersion,sourceGeneration:value.sourceGeneration,policyRevision:value.policyRevision };
  receipts.set(key,receipt);
  return receipt;
}
/** Retains one read now and answers where it lives. For a run that must link its output to the exact data it
 * read (automations); the same owner, bounds and deduplication as the read-through path, no provider call. */
export async function retainMarketReadNow(endpoint: string, data: unknown, signal?: AbortSignal): Promise<RetainedMarketRead> {
  if (!supported.test(endpoint) || !data) throw Error("This read is outside market read retention.");
  // An automation needs a current admission. A previous background receipt might have been withdrawn.
  const key = marketReadKey(endpoint, data);
  const response = await fetch("/api/alco/market/retain-read", {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint, data }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("The market read could not be retained (HTTP " + response.status + ").");
  const retained=await response.json();
  const receipt=noteReceipt(key, endpoint, retained);
  if (!receipt) throw Error("The market read is incomplete, no longer current, or missing its exact source receipt.");
  if (seen.size >= 120) seen.delete(seen.values().next().value!);
  seen.add(key);
  return receipt;
}
let draining = false,
  owners = 0,
  ownerController = new AbortController();
export function ownStockDeskRetention() {
  if (owners++ === 0) ownerController = new AbortController();
  return () => {
    if (--owners === 0) {
      queue.clear();
      ownerController.abort();
    }
  };
}
/** Reads waiting to be sent hold at most this many bytes; the oldest waiting reads give way. */
const QUEUED_BYTES = 8 * 1024 * 1024;
const queuedBytes = () => [...queue.values()].reduce((sum, item) => sum + item.bytes, 0);
/** Local read-through retention; no extra provider/model reads and one local write at a time. A read up to 4 MiB is
 * kept complete (the server keeps one over 250 KB as a multipart original); a larger one is not kept, and says so. */
export function retainMarketRead(endpoint: string, data: unknown) {
  if (!owners || !supported.test(endpoint) || !data) return;
  const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
  if (bytes > MARKET_READ_MAX_BYTES) {
    console.warn("Stock Desk read not kept in Unified Memory: larger than its 4 MiB bound.", { endpoint: endpoint.split("?")[0], bytes });
    return;
  }
  const key = marketReadKey(endpoint, data);
  if (seen.has(key) || queue.has(key)) return;
  while (queue.size && (queue.size >= 24 || queuedBytes() + bytes > QUEUED_BYTES)) queue.delete(queue.keys().next().value!);
  queue.set(key, { endpoint, data, bytes });
  void drain();
}
async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queue.size) {
      const [key, item] = queue.entries().next().value!;
      queue.delete(key);
      const owner=ownerController.signal;
      try {
        const response = await fetch("/api/alco/market/retain-read", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: item.endpoint, data: item.data }),
          signal: AbortSignal.any([
            owner,
            AbortSignal.timeout(item.bytes > 250_000 ? 30000 : 10000),
          ]),
        });
        if (!response.ok) throw Error("HTTP " + response.status);
        const receipt=await response.json().catch(()=>null);
        if(owner.aborted || !noteReceipt(key,item.endpoint,receipt)) continue;
        if (seen.size >= 120) seen.delete(seen.values().next().value!);
        seen.add(key);
      } catch (error) {
        if (!owner.aborted)
          console.warn(
            "Stock Desk source retention unavailable",
            error instanceof Error ? error.message : "Unknown failure",
          );
      }
    }
  } finally {
    draining = false;
  }
}
