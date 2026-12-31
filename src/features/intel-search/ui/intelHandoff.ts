import { isPrivateMailHandoff, pendingFilesFor, readIntelPendingContext } from '../runtime/execution/intelPendingContext';
import { researchHandoffSelection } from '../../../shared/universalHandoff';
import { researchSelection } from '../../ask-ai/runtime/researchSelection';
import { validAsOfDay, zoneDay } from '../../../shared/researchAsOf';

/** A sender's as-of date (a calendar day, or a view's timestamp read as the reader's day); anything else is ignored. */
function handedAsOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', text = value.trim();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : Number.isFinite(Date.parse(text)) ? zoneDay(Date.parse(text), zone) : undefined;
  return validAsOfDay(day, Date.now(), zone);
}

/** The whole text goes along as a file, and the pictures of the sender beside it. */
function contextFiles(prompt: string, pictures: File[]): { file: File; files?: File[] } {
  const file = new File([prompt], 'research-context.txt', { type: 'text/plain' });
  return pictures.length ? { file, files: [file, ...pictures] } : { file };
}

/** Explicit feature handoffs prepare a draft, never start a model turn. */
const HANDOFF_FRESH_MS = 2 * 60_000;
// A removed ticket leaves the consumer tag until a new explicit launch.
// Neither stale singleton fields nor a pending bridge draft belong to this display.
export function intelGraphLaunch(value: unknown) {
  if (!value || typeof value !== 'object' || !('graphTicket' in value || 'graphConsumer' in value)) return null;
  const launch = value as { graphConsumer?: unknown; graphTicket?: unknown };
  return { ticket: launch.graphConsumer === 'intel-search' && typeof launch.graphTicket === 'string'
    && launch.graphTicket.length <= 180 ? launch.graphTicket : undefined };
}

export function intelHandoff(launchData: unknown) {
  if (intelGraphLaunch(launchData)) return null;
  const launch = launchData && typeof launchData === 'object' ? launchData as Record<string, unknown> : {};
  const pending = readIntelPendingContext();
  if (isPrivateMailHandoff(launch)) return null;
  const age = pending && typeof pending.createdAt === 'number' ? Date.now() - pending.createdAt : Infinity;
  // A sender that names its session is matched exactly. One that only opens the route hands over
  // the newest context, and only briefly, so an old handoff can't appear in a later visit.
  const matched = typeof launch.sessionId === 'string'
    ? pending?.sessionId === launch.sessionId && age < 30 * 60_000
    : !pending?.sessionId && age < HANDOFF_FRESH_MS;
  const value = matched ? { ...pending, ...launch } : launch;
  const context = value.context && typeof value.context === 'object' ? value.context as Record<string, unknown> : {};
  const prompt = typeof value.prompt === 'string' ? value.prompt : '';
  const question = typeof value.question === 'string' ? value.question.slice(0, 4000)
    : prompt ? prompt.split('\n\n')[0].slice(0, 4000) : '';
  const text = typeof context.text === 'string' ? context.text.slice(0, 3000) : '';
  if (!question && !text && !prompt) return null;
  const label = typeof value.title === 'string' ? value.title.slice(0, 180)
    : typeof context.label === 'string' ? context.label.slice(0, 180) : 'Investigation context';
  // Full packets are explicit attachments, not a silently truncated inline excerpt.
  const selection = researchSelection(value.selection);
  const selectedIds = Array.isArray(value.selectedIds)
    ? [...new Set(value.selectedIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 180))].slice(0, 60)
    : undefined;
  const handoff = value.universalHandoff && typeof value.universalHandoff === 'object'
    ? (value.universalHandoff as { handoffId?: string; intent?: string; items?: Array<{ objectId: string; revision: number; title: string }>; policyFloor?: { sensitivity?: string; modelProcessing?: string } })
    : undefined;
  const memorySelection = researchHandoffSelection(value.universalHandoff);
  const asOf = handedAsOf(value.asOf), pictures = matched ? pendingFilesFor(pending?.createdAt) : [];
  return { sequence: typeof value.createdAt === 'number' ? value.createdAt : Date.now(), label, question, text,
    ...(asOf ? { asOf } : {}),
    ...(selectedIds?.length ? { selectedIds } : {}),
    ...(memorySelection ? {memorySelection} : {}),
    ...(handoff?.items?.length ? { universalHandoff: handoff } : {}),
    ...(selection ? { selection } : {}),
    ...(prompt && !handoff?.items?.length ? contextFiles(prompt, pictures) : {}) };
}
