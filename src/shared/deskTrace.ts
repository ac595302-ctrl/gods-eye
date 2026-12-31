import type {SportsReviewPanel,SportsReviewRow} from './sportsReview';
import { z } from 'zod';
import type { WorldMemoryNode, WorldMemoryEdge } from '../types/worldMemory';

const id = z.string().min(1).max(300);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const version = z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const stockSymbol = z.string().regex(/^[A-Z0-9.\-^=]{1,24}$/);

export const stockEditionPin = z.object({
  sourceId: id, snapshotId: id, snapshotRevision: revision,
  sourceVersion: version, sourceGeneration: revision, policyRevision: version,
}).strict();
export type StockEditionPin = z.infer<typeof stockEditionPin>;

export const stockChartWindow = z.object({
  symbol: stockSymbol, resolution: z.enum(['D', '5']), from: revision, to: revision,
}).strict().refine(value => value.from > 0 && value.to > value.from && value.to <= 253402300799);
export type StockChartWindow = z.infer<typeof stockChartWindow>;

export const stockTraceRequest = z.object({
  kind: z.literal('stock-section'), version: z.literal(2), purpose: z.literal('display'),
  origin: z.literal('stock-desk'), destination: z.literal('neural-map'),
  stage: z.enum(['prepare','verify']), focusSymbol: stockSymbol,
  workspace: stockEditionPin,
  chart: z.object({ edition: stockEditionPin, window: stockChartWindow }).strict().optional(),
  proofDigest: digest.optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.stage === 'verify') !== !!value.proofDigest || (value.chart && (
    value.chart.window.symbol !== value.focusSymbol || value.chart.edition.sourceId === value.workspace.sourceId
    || value.chart.edition.snapshotId === value.workspace.snapshotId)))
    ctx.addIssue({ code:'custom', message:'Invalid selected Stock Desk observation.' });
});
export type StockTraceRequest = z.infer<typeof stockTraceRequest>;

/** Shared read-only presentation for Stock Desk and Sports. The distinct
 * producer-owned resolvers must provide these exact, authorized projections. */
export type DeskTraceEvidence =
  | { state:'series'; label:string; unit:string|null; source:string; from:number; to:number; total:number;
      points:readonly {time:number;value:number}[]; sampling:string }
  | { state:'timeline'; label:string; events:readonly {at:string;label:string;detail?:string}[] }
  | { state:'metrics';label:string;rows:readonly {label:string;value:string;detail?:string}[] }
  | { state:'table'; label:string; source:string; observedAt:string; rows:readonly SportsReviewRow[]; omitted:number; coverage?:string; comparison?:'score'; resultStrip?:boolean; sportsPanel?:SportsReviewPanel }
  | { state:'unsupported'|'unretained'; label:string };

export type DeskTraceProvenance = {
  originLabel: 'Stock Desk'|'Sports Desk';
  title: string;
  observationTime: string|null;
  evidence: DeskTraceEvidence;
  additionalEvidence?: readonly DeskTraceEvidence[];
  scope: string;
  exportPolicy: 'allowed'|'restricted'|'prohibited';
  sourceCount: number;
  sourceRefs?: readonly string[];
  recordCount: number;
  relationshipCount: number;
};
export type DeskTraceProjection = {
  proofDigest: string;
  expiresAt: number;
  nodes: WorldMemoryNode[];
  edges: WorldMemoryEdge[];
  provenance: DeskTraceProvenance;
};
export type StockTraceResult = { ok:true; projection:DeskTraceProjection }
  | { ok:false; reason:'access'|'stale'|'invalid'|'unretained'|'unavailable' };

/** The save response can contain more information; the launch carries only pins. */
export function readStockEditionPin(value: {
  sourceId?:unknown;snapshotId?:unknown;snapshotRevision?:unknown;sourceVersion?:unknown;
  sourceGeneration?:unknown;policyRevision?:unknown;
} | null | undefined) {
  if (!value) return null;
  const parsed = stockEditionPin.safeParse({
    sourceId:value.sourceId,snapshotId:value.snapshotId,snapshotRevision:value.snapshotRevision,
    sourceVersion:value.sourceVersion,sourceGeneration:value.sourceGeneration,policyRevision:value.policyRevision,
  });
  return parsed.success ? parsed.data : null;
}
