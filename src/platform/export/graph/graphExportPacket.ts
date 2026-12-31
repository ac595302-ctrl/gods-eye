import { z } from 'zod';

/** A presentation packet issued by the eventual local-export authority.
 * This is intentionally a separate contract from the display/handoff v2 receipt.
 * Shape validation does not authorize a download: its owner must release the
 * artifact only after the exact graph/export proof has been revalidated. */
export const GRAPH_EXPORT_SCHEMA = 'gods-eye.graph-export/v1';
export const GRAPH_EXPORT_LIMITS = { nodes: 60, relations: 200, memberships: 2000, originals: 200, packetBytes: 8 * 1024 * 1024, fileBytes: 32 * 1024 * 1024 } as const;

// XML/Office cannot preserve these code points. Refuse before encoding any
// representation instead of allowing one format to silently remove them.
const xmlInvalid = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const text = (max: number) => z.string().max(max).refine(value => !xmlInvalid.test(value), 'Text contains an unsupported code point.');
const key = (max = 180) => text(max).refine(value => Boolean(value) && value.trim() === value, 'Missing or malformed identifier.');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const sourceRef = z.object({ sourceId: key(300), version: z.string().regex(/^(?:[a-f0-9]{16}|[a-f0-9]{64})$/) }).strict();
const originalRef = z.object({ originalId: key(), sha256: digest }).strict();
const originalRefs = z.array(originalRef).max(GRAPH_EXPORT_LIMITS.originals);
const sourceRefs = z.array(sourceRef).max(GRAPH_EXPORT_LIMITS.memberships);
const time = z.object({ value: text(40), precision: z.enum(['year', 'month', 'day', 'instant', 'unknown']) }).strict();
const location = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), basis: z.enum(['recorded', 'approximate']) }).strict();

const node = z.object({
  objectId: key(), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), title: text(1000),
  kind: text(80), subtype: text(120).nullable(), reviewStatus: text(100), epistemicClass: text(100), location: location.nullable().optional(),
  observedAt: time.optional(), sourceIds: sourceRefs, originals: originalRefs,
}).strict();
const relation = z.object({
  relationId: key(), revision, relationKey: key(300), sourceObjectId: key(), targetObjectId: key(),
  direction: z.enum(['directed', 'symmetric']), relationType: text(120), label: text(1000),
  status: z.enum(['draft', 'verified']), epistemicStatus: text(100), validationStatus: text(100),
  basis: z.enum(['operator','source']), scheme: text(120).nullable(), validFrom: text(40).nullable(), validTo: text(40).nullable(),
  validFromPrecision: time.shape.precision.optional(), validToPrecision: time.shape.precision.optional(),
  sourceIds: sourceRefs, originals: originalRefs,
}).strict();
const source = sourceRef.extend({
  title: text(1000).optional(), sourceApp: text(100).optional(), attribution: text(1000).optional(),
  publishedAt: time.optional(), licence: text(400).optional(),
}).strict();

const pair = (value: { sourceId: string; version: string }) => JSON.stringify([value.sourceId, value.version]);
const unique = (ids: string[]) => new Set(ids).size === ids.length;

export const graphExportPacketSchema = z.object({
  schema: z.literal(GRAPH_EXPORT_SCHEMA), purpose: z.literal('local-export'),
  title: text(1000).refine(Boolean, 'Choose a title.'),
  scope: z.object({ origin: z.enum(['neural-map', 'world-map']), profile: z.enum(['investigative', 'factual-default']),
    selection: z.literal('exact-selection'), label: text(1000), omissions: z.object({
      nodes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), relations: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), sources: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    }).strict() }).strict(),
  receipt: z.object({ proofDigest: digest, graphRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    policyFingerprint: key(128), authorizedAt: z.string().datetime(), expiresAt: z.string().datetime().nullable(),
    exportPolicy: z.enum(['allowed', 'restricted']), sensitivity: z.enum(['public', 'internal', 'sensitive']),
  }).strict(),
  nodes: z.array(node).min(1).max(GRAPH_EXPORT_LIMITS.nodes),
  relations: z.array(relation).max(GRAPH_EXPORT_LIMITS.relations),
  sources: z.array(source).max(GRAPH_EXPORT_LIMITS.memberships),
}).strict().superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  const ids = new Set(value.nodes.map(item => item.objectId));
  const sources = new Set(value.sources.map(pair));
  if (ids.size !== value.nodes.length || !unique(value.relations.map(item => item.relationId)) ||
      !unique(value.relations.map(item => item.relationKey)) || sources.size !== value.sources.length)
    fail('Repeated graph identity.');
  if (value.relations.some(item => item.sourceObjectId===item.targetObjectId || !ids.has(item.sourceObjectId) || !ids.has(item.targetObjectId)))
    fail('A relation lies outside the exact graph selection.');
  const members = [...value.nodes, ...value.relations];
  let memberships = 0, originals = 0; const used = new Set<string>();
  const originalDigests = new Map<string,string>();
  for (const item of members) {
    memberships += item.sourceIds.length; originals += item.originals.length;
    if (!unique(item.sourceIds.map(pair)) || !unique(item.originals.map(ref => ref.originalId))) fail('Repeated source or original witness.');
    for (const original of item.originals) {
      const held=originalDigests.get(original.originalId);
      if(held!==undefined&&held!==original.sha256)fail('An immutable original has conflicting digests.');
      originalDigests.set(original.originalId,original.sha256);
    }
    for (const ref of item.sourceIds) {
      const id = pair(ref);
      if (!sources.has(id)) fail('A selected record refers to an absent approved source version.');
      used.add(id);
    }
  }
  if (memberships > GRAPH_EXPORT_LIMITS.memberships || originals > GRAPH_EXPORT_LIMITS.originals) fail('Narrow the selected graph to the source witness budget.');
  if (used.size !== sources.size) fail('An unreferenced source must not enter the export.');
});
export type GraphExportPacket = z.infer<typeof graphExportPacketSchema>;

export function parseGraphExportPacket(input: unknown): GraphExportPacket {
  const parsed = graphExportPacketSchema.parse(input);
  if (new TextEncoder().encode(JSON.stringify(parsed)).byteLength > GRAPH_EXPORT_LIMITS.packetBytes)
    throw Error('The approved graph packet exceeds the local export byte budget. Narrow the selection.');
  return parsed;
}

export function graphExportSummary(packet: GraphExportPacket) {
  return {
    title: packet.title, scope: packet.scope, receipt: packet.receipt,
    counts: { nodes: packet.nodes.length, relations: packet.relations.length, sources: packet.sources.length },
  };
}
