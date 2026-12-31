import {canonicalSelectionSchema,canonicalSourceVersionsSchema} from './canonicalParentPins';
import { z } from 'zod';
import { parseAnalyticsOutputLaunch, type AnalyticsOutputLaunch } from './analyticsOutputLocator';
import type { CanonicalParentPin } from './canonicalParentPins';
import { parseNodeConstructLaunch, type NodeConstructLaunch } from './nodeConstructLocator';
import { evidenceNavigationSchema, type EvidenceNavigation } from './evidenceNavigation';
import { buildMemoryMapLayer } from './memoryMapLayer';

export const UNIVERSAL_HANDOFF_DESTINATIONS = [
  'neural-map',
  'world-map',
  'intel-search',
  'report-studio',
  'analytics',
  'reader',
  'predictions',
  'files',
  'alco',
] as const;

export type UniversalHandoffDestination = (typeof UNIVERSAL_HANDOFF_DESTINATIONS)[number];

export const UNIVERSAL_HANDOFF_INTENTS = ['open', 'send', 'refine'] as const;
export type UniversalHandoffIntent = (typeof UNIVERSAL_HANDOFF_INTENTS)[number];

export const universalHandoffRequestSchema = z
  .object({
    version: z.literal(1),
    origin: z.string().trim().min(1).max(80),
    intent: z.enum(UNIVERSAL_HANDOFF_INTENTS),
    destination: z.enum(UNIVERSAL_HANDOFF_DESTINATIONS),
    records: z
      .array(
        z
          .object({
            objectId: z.string().trim().min(1).max(180),
            expectedRevision: z.number().int().nonnegative().optional(),
            expectedSources: canonicalSourceVersionsSchema.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(60),
    passage: z
      .object({
        objectId: z.string().trim().min(1).max(180),
        text: z.string().trim().min(1).max(2400),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = value.records.map((item) => item.objectId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: 'Choose distinct canonical records for a handoff.' });
    }
    if (value.passage && !ids.includes(value.passage.objectId)) {
      ctx.addIssue({ code: 'custom', message: 'Selected passage must belong to one of the handed-off records.' });
    }
  });

export type UniversalHandoffRequest = z.infer<typeof universalHandoffRequestSchema>;

export interface ResolvedUniversalHandoffItem {
  objectId: string;
  revision: number;
  kind: string;
  subtype: string | null;
  title: string;
  displayTitle?: string;
  description: string;
  evidenceText?: string;
  evidenceTruncated?: boolean;
  promptReferenceOnly?: boolean;
  sensitivity: 'public' | 'internal' | 'sensitive' | 'restricted';
  textRevision: string;
  sourceIds: Array<{ sourceId: string; version: string; sourceApp: string }>;
  originalIds: string[];
  location: { lat: number; lng: number; basis: 'recorded' | 'approximate' } | null;
  publication: { url: string; publisher?: string; publishedAt?: string; snippet?: string } | null;
  analyticsOutput: AnalyticsOutputLaunch | null;
  analyticsWorkflow?: CanonicalParentPin;
  analyticsSource: { sourceId: string; sourceRevision: string } | null;
  nodeConstruct: NodeConstructLaunch | null;
  /** Internal Workflow admission fields. Neither a durable grant nor a substitute for the pinned parents. */
  workflowTargets?:string[];
  marketEdition?:{snapshotId:string;snapshotRevision:number;sourceId:string;sourceVersion:string;sourceGeneration:number;policyRevision:string};
  marketSymbol: string | null;
  passage: { sourceId: string; text: string; start: number; end: number } | null;
}

export interface UniversalHandoffPolicyFloor {
  sensitivity: 'public' | 'internal' | 'sensitive' | 'restricted';
  retention: string;
  exportPolicy: string;
  modelProcessing: string;
  allowedApplications?: string[];
  expiresAt?: string;
}

export interface ResolvedUniversalHandoff {
  version: 1;
  handoffId: string;
  resolvedAt: string;
  origin: string;
  intent: UniversalHandoffIntent;
  destination: UniversalHandoffDestination;
  policyFloor: UniversalHandoffPolicyFloor;
  items: ResolvedUniversalHandoffItem[];
  placedCount: number;
  unplacedCount: number;
}

/** Build a strict research selection from the operator handoff, not its preview text. */
export function researchHandoffSelection(value: unknown) {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return undefined;
  const parsed = canonicalSelectionSchema.safeParse(value.items.map(item => ({
    objectId: item?.objectId,
    expectedRevision: item?.revision,
    ...(Array.isArray(item?.sourceIds) ? {
      expectedSources: item.sourceIds.map((source: {sourceId: string;version: string}) => ({
        sourceId: source.sourceId, version: source.version,
      })),
    } : {}),
  })));
  return parsed.success ? parsed.data : undefined;
}

function deterministicUuid(seedHex: string, variantNibble: string): string {
  const hex = /^[a-f0-9]{32,64}$/i.test(seedHex) ? seedHex.toLowerCase().padEnd(32, '0') : '0'.repeat(32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${variantNibble}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

const DESTINATION_TITLES: Record<UniversalHandoffDestination, string> = {
  'neural-map': 'Neural Map',
  'world-map': 'World Map',
  'intel-search': 'Intel Search',
  'report-studio': 'Report Studio',
  analytics: 'Analytics',
  reader: 'Article Reader',
  predictions: 'Predictions',
  files: 'Unified Files',
  alco: 'Stock Desk',
};

/** Maps UI/window destination IDs to canonical SourcePolicy.allowedApplications names. */
export function canonicalApplicationId(destination: UniversalHandoffDestination): string {
  if (destination === 'alco') return 'stock-desk';
  if (destination === 'reader') return 'article-reader';
  return destination;
}

/** Builds the exact window launch payload for a server-verified universal handoff.
 * Opening a destination never starts a model call automatically. */
/** A live dataset's Memory record (F-407 A4): its rows stay in the dataset store and are read through the dataset. */
const isLiveDatasetItem = (item: { kind: string; evidenceText?: string | null; description?: string | null }) =>
  item.kind === 'dataset' && /^Live dataset:/.test(item.evidenceText || item.description || '');

export function buildUniversalHandoffLaunch(
  resolved: ResolvedUniversalHandoff,
  returnTo?: { windowId?: string; appType?: string; title?: string },
): {
  type: UniversalHandoffDestination;
  title: string;
  data: Record<string, unknown>;
  size: { width: number; height: number };
} {
  const first = resolved.items[0];
  const displayTitle = first.displayTitle || first.title;
  const canonicalSelection = resolved.items.map((item) => ({
    objectId: item.objectId,
    revision: item.revision,
    textRevision: item.textRevision,
    title: item.displayTitle || item.title,
    kind: item.kind,
    subtype: item.subtype,
  }));
  const navigation: EvidenceNavigation = evidenceNavigationSchema.parse({
    context: {
      kind: 'memory',
      title: resolved.items.length === 1 ? displayTitle : `${displayTitle} (+${resolved.items.length - 1} more)`,
      objectId: first.objectId,
      textRevision: first.textRevision,
    },
    objectId: first.objectId,
    ...(first.location ? { location: first.location } : {}),
  });
  const baseReturnTo = {
    ...(returnTo || {}),
    canonicalSelection,
    handoffId: resolved.handoffId,
    intent: resolved.intent,
  };
  const sharedData = {
    evidenceNavigation: navigation,
    returnTo: baseReturnTo,
  };

  switch (resolved.destination) {
    case 'neural-map': {
      if (resolved.items.length === 1 && first.nodeConstruct) {
        const construct = parseNodeConstructLaunch({
          ...first.nodeConstruct,
          action: resolved.intent === 'refine' ? 'refine' : 'open',
        });
        if (construct) {
          return {
            type: 'neural-map',
            title: DESTINATION_TITLES['neural-map'],
            data: { ...sharedData, nodeConstruct: construct },
            size: { width: 1240, height: 820 },
          };
        }
      }
      if (resolved.items.length === 1 && resolved.intent === 'open') {
        return {
          type: 'neural-map',
          title: DESTINATION_TITLES['neural-map'],
          data: {
            ...sharedData,
            initialEntityId: first.objectId,
            initialEntityLabel: first.title,
            initialIncludeNeighbours: true,
          },
          size: { width: 1240, height: 820 },
        };
      }
      return {
        type: 'neural-map',
        title: DESTINATION_TITLES['neural-map'],
        data: {
          ...sharedData,
          initialObjectIds: resolved.items.map((item) => item.objectId),
          initialEntityLabel:
            resolved.items.length === 1 ? first.title : `${resolved.items.length} selected Memory records`,
          initialIncludeNeighbours: true,
          ...(resolved.intent === 'refine'
            ? {
                initialBuildRefinePrompt: `Arrange and connect ${
                  resolved.items.length === 1
                    ? `“${first.title}”`
                    : `these ${resolved.items.length} selected Unified Memory records`
                } clearly while preserving their canonical identities.`,
              }
            : {}),
        },
        size: { width: 1240, height: 820 },
      };
    }

    case 'world-map': {
      // A live dataset record opens as a live layer from its rows (F-407 A4), not as one unplaced record.
      if (resolved.items.length === 1 && isLiveDatasetItem(first)) {
        return { type: 'world-map', title: DESTINATION_TITLES['world-map'], data: { ...sharedData, table: { liveDatasetRecord: first.objectId, name: first.title } }, size: { width: 1240, height: 820 } };
      }
      const placed = resolved.items.filter((item) => item.location !== null);
      const layer = buildMemoryMapLayer({
        id: 'handoff-memory-layer',
        name:
          resolved.items.length === 1
            ? `Handoff · ${first.title}`.slice(0, 150)
            : `Handoff · ${placed.length} placed of ${resolved.items.length}`,
        scope: `universal-handoff:${resolved.origin}`,
        nodes: resolved.items.map((item) => ({
          id: item.objectId,
          label: item.title,
          type: item.subtype || item.kind,
          metadata: item.location ? { lat: item.location.lat, lng: item.location.lng } : {},
        })),
        links: [],
      });
      const anchor = placed[0]?.location;
      return {
        type: 'world-map',
        title: DESTINATION_TITLES['world-map'],
        data: {
          ...sharedData,
          memoryLayer: layer,
          ...(anchor ? { focus: { lat: anchor.lat, lng: anchor.lng, title: placed[0].title } } : {}),
        },
        size: { width: 1240, height: 820 },
      };
    }

    case 'intel-search': {
      const verbPrompt =
        resolved.intent === 'refine'
          ? `Refine, verify and challenge the evidence for ${
              resolved.items.length === 1 ? `“${first.title}”` : `these ${resolved.items.length} canonical records`
            }: identify missing links, competing explanations and any unconfirmed assumptions.`
          : `Investigate ${
              resolved.items.length === 1 ? `“${first.title}”` : `these ${resolved.items.length} canonical records`
            } using ${resolved.items.length === 1 ? 'its' : 'their'} retained Unified Memory evidence and linked sources.`;
      const contextLines = [
        `Universal Unified Memory handoff (${resolved.intent}) · ${resolved.items.length} verified record${
          resolved.items.length === 1 ? '' : 's'
        }`,
        `Policy floor: sensitivity=${resolved.policyFloor.sensitivity}, modelProcessing=${resolved.policyFloor.modelProcessing}, exportPolicy=${resolved.policyFloor.exportPolicy}`,
        ...resolved.items.map((item) =>
          [
            `Record: ${item.title} [${item.objectId} · rev ${item.revision} · textRev ${item.textRevision.slice(0, 12)}]`,
            `Type: ${item.kind}${item.subtype ? ` / ${item.subtype}` : ''} · Sensitivity: ${item.sensitivity}`,
            `Backing sources: ${item.sourceIds.map((s) => `${s.sourceId}@${s.version.slice(0, 10)} (${s.sourceApp})`).join(', ')}`,
            ...(item.originalIds.length ? [`Attached originals: ${item.originalIds.join(', ')}`] : []),
            ...(item.passage
              ? [
                  `Selected verbatim passage (${item.passage.sourceId} [${item.passage.start},${item.passage.end}]):\n"${item.passage.text}"`,
                ]
              : []),
            item.promptReferenceOnly ? 'Read this canonical record through the Memory tool if its current access permits.' : item.evidenceText ? `Retained source text${item.evidenceTruncated?' (bounded excerpt; read canonical record for the rest)':''}:\n${item.evidenceText}` : item.description ? `Summary only:\n${item.description.slice(0, 1600)}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        ),
      ].join('\n\n');
      return {
        type: 'intel-search',
        title: DESTINATION_TITLES['intel-search'],
        data: {
          ...sharedData,
          createdAt: Date.now(),
          title:
            resolved.items.length === 1
              ? `Memory · ${first.title}`.slice(0, 160)
              : `Memory · ${resolved.items.length} records`,
          question: verbPrompt,
          prompt: contextLines,
          selectedIds: resolved.items.map((item) => item.objectId),
          universalHandoff: resolved,
        },
        size: { width: 1260, height: 820 },
      };
    }

    case 'report-studio': {
      const question =
        resolved.intent === 'refine'
          ? `Refine a source-backed brief from ${
              resolved.items.length === 1 ? `“${first.title}”` : `these ${resolved.items.length} canonical records`
            }, highlighting what is corroborated, what remains uncertain, and any policy or scope limits.`
          : `Write a source-backed brief on ${
              resolved.items.length === 1 ? `“${first.title}”` : `these ${resolved.items.length} canonical records`
            }, preserving exact citations and coverage limits.`;
      const annotations = resolved.items.map((item, idx) => ({
        id: deterministicUuid(item.textRevision, String(idx % 10)),
        kind: 'note' as const,
        text: (item.passage
          ? `${item.title} — verbatim passage: "${item.passage.text}"`
          : `${item.title}: ${item.description || item.kind}`
        ).slice(0, 1800),
        context: {
          kind: 'memory' as const,
          title: item.title.slice(0, 500),
          objectId: item.objectId,
          textRevision: item.textRevision,
        },
        evidence: [],
      }));
      const snapshot = {
        version: 1 as const,
        conversationId: deterministicUuid(first.textRevision, '9'),
        title: (resolved.items.length === 1 ? first.title : `${resolved.items.length} Memory records`).slice(0, 200),
        capturedAt: resolved.resolvedAt,
        investigation: {
          version: 'intel-investigation/v1' as const,
          revision: 1,
          annotations,
        },
        receipts: [],
      };
      const contextText = resolved.items
        .map((item) =>
          [
            `${item.title} [Canonical ID: ${item.objectId} · rev ${item.revision} · textRev ${item.textRevision.slice(0, 12)}]`,
            `Type: ${item.kind}${item.subtype ? ` / ${item.subtype}` : ''} · Sensitivity: ${item.sensitivity}`,
            ...(item.originalIds.length ? [`Attached originals: ${item.originalIds.join(', ')}`] : []),
            ...(item.passage ? [`Verbatim passage: "${item.passage.text}"`] : []),
            // A live dataset record (F-407 A4): the report shows its rows through a block the app fills and keeps current.
            ...(isLiveDatasetItem(item) ? [`This is a live dataset. To show its rows, write a godseye-dataset block with "dataset":"${item.objectId}" and the column names listed below; the app reads the rows and keeps them current. Do not copy values into the block.`] : []),
            item.promptReferenceOnly ? 'Read this canonical record through the Memory tool if its current access permits.' : item.evidenceText ? `Retained source text${item.evidenceTruncated?' (bounded excerpt; read canonical record for the rest)':''}:\n${item.evidenceText}` : `Summary only: ${item.description || 'No retained source text available.'}`,
          ]
            .filter(Boolean)
            .join('\n'),
        )
        .join('\n\n');
      return {
        type: 'report-studio',
        title: DESTINATION_TITLES['report-studio'],
        data: {
          ...sharedData,
          title: snapshot.title,
          question,
          selectedIds: resolved.items.map(item=>item.objectId),
          context: contextText,
          citations: resolved.items.map((item) => ({
            id: item.objectId,
            provider: 'memory',
            remoteId: item.objectId,
            title: item.title,
          })),
          source: resolved.origin,
          investigationSnapshot: snapshot,
          universalHandoff: resolved,
        },
        size: { width: 1240, height: 800 },
      };
    }

    case 'analytics': {
      const output = first.analyticsOutput ? parseAnalyticsOutputLaunch(first.analyticsOutput) : null;
      return {
        type: 'analytics',
        title: DESTINATION_TITLES.analytics,
        data: first.analyticsWorkflow
          ? { ...sharedData, analyticsWorkflow: first.analyticsWorkflow }
          : output ? { ...sharedData, analyticsOutput: output } : {
              ...sharedData,
              sourceId: first.analyticsSource?.sourceId,
              expectedSourceRevision: first.analyticsSource?.sourceRevision,
            },
        size: { width: 1180, height: 780 },
      };
    }

    case 'reader': {
      return {
        type: 'reader',
        title: DESTINATION_TITLES.reader,
        data: {
          ...sharedData,
          id: first.objectId,
          title: first.title,
          link: first.publication?.url || '',
          source: first.publication?.publisher || '',
          pubDate: first.publication?.publishedAt || '',
          contentSnippet: first.publication?.snippet || first.description,
          snippetOrigin: 'unified-memory',
        },
        size: { width: 1020, height: 760 },
      };
    }

    case 'predictions': {
      return {
        type: 'predictions',
        title: DESTINATION_TITLES.predictions,
        data: {
          ...sharedData,
          ...(resolved.items.every((item) => item.publication?.url)
            ? { story: { storyTitle: first.title, articles: resolved.items.map((item) => ({ link: item.publication!.url, title: item.title })) } }
            : { subjectId: first.objectId, subjectLabel: first.title }),
        },
        size: { width: 1200, height: 800 },
      };
    }

    case 'alco': {
      return {
        type: 'alco',
        title: DESTINATION_TITLES.alco,
        data: {
          ...sharedData,
          investigationContext: {
            kind: 'market',
            title: first.title,
            symbol: first.marketSymbol || first.title,
          },
        },
        size: { width: 1240, height: 800 },
      };
    }

    case 'files':
    default:
      return {
        type: 'files',
        title: DESTINATION_TITLES.files,
        data: { ...sharedData, objectId: first.objectId },
        size: { width: 1180, height: 780 },
      };
  }
}
