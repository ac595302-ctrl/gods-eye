import type { OriginalKind } from '../../originals/shared/originalKinds';
import type { SeenSteps, Standing, Step } from './sharedLog';
import type { StartMark } from './stepStore';

/** What the window and the app's own server say to each other about a document that is edited together (21 Dec 2026). */
export type TogetherWay = 'folder' | 'network';
/** `host`: made the session. In the network way the host's app is the meeting point; it ends when the host ends it. */
export type TogetherRole = 'host' | 'guest';
/** Where someone is in the document: said in words, and named so that "Go there" can find it. */
export type TogetherPlace = { text: string; at: string };
export type TogetherPerson = {
  id: string; name: string;
  /** The names their steps have: one for each window they opened. */
  names: string[];
  place?: TogetherPlace;
  /** When they were last heard of. */
  seenAt: number;
  /** Their line is open now (network), or they were heard of a moment ago (folder). */
  here: boolean;
};
export type TogetherView = {
  docId: string; kind: OriginalKind; title: string; way: TogetherWay; role: TogetherRole;
  /** My own names in this session, the present one first: a new one for each start. */
  me: string[]; name: string;
  /** The shared folder's name. */
  folder?: string;
  /** `off`: changes are kept and sent later. `ended`: the host ended the session, or it can no longer go on. */
  line: 'on' | 'off' | 'ended'; reason?: string;
  people: TogetherPerson[];
  invite?: { code: string; until: number };
};
/** `line`: the copy of the document in that window which it is for. */
export type TogetherEvent = { line?: string } & (
  | { type: 'steps'; docId: string; steps: Step[] }
  | { type: 'view'; docId: string; view: TogetherView }
  /** The kept start changed so that a window must begin again from it. */
  | { type: 'again'; docId: string }
  /** Time to make a new start of what everyone has. */
  | { type: 'compact'; docId: string; others: Standing[]; clean: boolean });
export const TOGETHER_NAME = 60;
/** A person's name or place as it may be shown: one line, bounded. */
export const cleanWords = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, most).trim() : '');
export const isPersonId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{8,40}$/.test(value);
export const readHave = (value: unknown): SeenSteps => (value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([by, n]) => isPersonId(by) && Number.isSafeInteger(n) && (n as number) > 0).slice(0, 5_000)) as SeenSteps : {});
export function readMark(value: unknown): StartMark | null {
  const { t, have, floor, made } = (value ?? {}) as Record<string, unknown>, at = floor as { t?: unknown; by?: unknown } | undefined;
  if (!Number.isSafeInteger(t) || (t as number) < 0) return null;
  return { t: t as number, have: readHave(have), ...(at && Number.isSafeInteger(at.t) && isPersonId(at.by) ? { floor: { t: at.t as number, by: at.by } } : {}), ...(isPersonId(made) ? { made } : {}) };
}
