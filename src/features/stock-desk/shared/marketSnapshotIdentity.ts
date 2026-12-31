import { completedSessions } from './chartIndicators';
import { assessHistory } from './candleEvidence';

/** Capture time is receipt metadata, never part of semantic snapshot identity. */
export function semantic(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(semantic);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .filter(
          ([key]) =>
            ![
              "receivedAt",
              "retrievedAt",
              "capturedAt",
              "generatedAt",
              "completedAt",
              "createdAt",
              "canonical",
            ].includes(key),
        )
        .map(([key, item]) => [key, semantic(item)]),
    );
  return value;
}

/** Keep the Memory packet identity stable across the renderer and the writer.
 * Include every reported bar and provider field, plus daily session finality. */
export function marketPacketIdentity(endpoint:URL,data:Record<string,unknown>,payload:unknown,
  history:ReturnType<typeof assessHistory>|null,symbol:string) {
  const scope=endpoint.pathname+endpoint.search;
  // A daily bar can close without changing price. The first post-close
  // acquisition must remain distinguishable from the intraday packet on replay.
  const received=typeof data.retrievedAt==='string' ? Date.parse(data.retrievedAt) : NaN;
  const finality = history && endpoint.searchParams.get('resolution') === 'D' && Number.isFinite(received) &&
    received <= Date.now()+1000 && (!data.exchangeTimezone || data.exchangeTimezone==='America/New_York' || /-USD$/.test(symbol))
    ? { calendar:/-USD$/.test(symbol)?'utc-v1':'us-v1', through:completedSessions(history.rows,symbol,received).at(-1)?.time ?? null }
    : undefined;
  return {schema:2,scope,payload,finality};
}

/** Prepare a reference to the exact drawn chart without retaining another
 * packet, reading the provider again, or sending raw bars to research. */
export async function drawnChartSource(path:string,raw:unknown){
  const endpoint=new URL(path,'http://localhost');
  const data=raw as Record<string,unknown>;
  const history=assessHistory(data,endpoint.searchParams);
  if(endpoint.pathname!=='/chart'||history.mismatch||!history.accepted)return;
  endpoint.searchParams.sort();
  const symbol=endpoint.searchParams.get('symbol')?.trim().toUpperCase();
  if(!symbol)return;
  const key=marketPacketIdentity(endpoint,data,semantic(data),history,symbol);
  return marketSourceId(key);
}

export function screenRunSource(data:Record<string,unknown>){
  return marketSourceId(marketPacketIdentity(new URL('/alco/screener','http://localhost'),data,semantic(data),null,''));
}

async function marketSourceId(key: ReturnType<typeof marketPacketIdentity>){
  const bytes=new TextEncoder().encode(JSON.stringify(key));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return 'market-source:alco_source_'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
