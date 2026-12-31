/** Memory Review as decisions (22 Dec 2026). The attention rules list single records; a person decides about them in
 * groups: everything the app read in one article is one decision, two entries that may be one person are another. */

/** One record the person answers about. `ref` names it for the server: `record:`, `pair:`, `link:` or `article:`. */
export interface ReviewItem {
  ref: string;
  text: string;
  /** What the reading of the article adds: a date, or that the article only suggests or denies it. */
  note?: string;
  /** The article's own sentences behind it. */
  quotes?: string[];
  /** The canonical record, for "Open the record". */
  objectId?: string;
  imageUrl?: string;
  url?: string;
  publishedAt?: string;
}

export interface ReviewSource {
  title: string;
  publisher: string;
  publishedAt?: string;
  url?: string;
  imageUrl?: string;
  objectId?: string;
}

export interface ReviewSide {
  objectId: string;
  label: string;
  type: string;
  summary?: string;
  /** Articles that name it, newest first. */
  sources: ReviewSource[];
  links: number;
}

export type ReviewKind = 'statements' | 'companies' | 'pair' | 'links' | 'impossible-links' | 'articles' | 'failed';

export interface ReviewDecision {
  key: string;
  kind: ReviewKind;
  items: ReviewItem[];
  /** The article the items come from (statements). */
  source?: ReviewSource;
  /** What the items have in common: a publisher (articles), a record (links), an error (failed). */
  about?: string;
  /** Exactly two sides (pair). */
  sides?: [ReviewSide, ReviewSide];
  /** Why two entries were put side by side (pair). */
  reasons?: string[];
  since?: string;
}

export interface ReviewBoard {
  decisions: ReviewDecision[];
  /** Records behind the decisions on the board. */
  records: number;
  /** Statements and articles that wait but are not on the board yet; it is read in steps. */
  behind: { statements: number; articles: number };
  /** Records the person put off to a later date; they are left out unless asked for. */
  later: number;
  checkedAt: string;
}

export type ReviewAnswer = 'yes' | 'no' | 'later';
export interface ReviewAnswerInput { ref: string; answer: ReviewAnswer; /** Articles only: keep the text without its people and places. */ sourceOnly?: boolean; /** Kept with the record's history. */ note?: string }
/** What was written, so that Undo takes back exactly that. */
export interface ReviewReceipt { ref: string; answer: ReviewAnswer; mergeId?: string; relationId?: string; candidateId?: string }
export interface ReviewOutcome { ref: string; ok: boolean; /** Decided before, elsewhere. */ already?: boolean; error?: string; receipt?: ReviewReceipt; /** What Undo could not take back in full, in plain words. */ note?: string }

/** The place in Review of an item from the attention list, so that an alert or a widget lands on the decision it named. */
export function reviewFocusOf(key: string): string | null {
  const [rule, ...rest] = key.split(':'), id = rest.join(':');
  if (rule === 'review-required' || (rule === 'identity-review' && id !== 'candidates')) return 'record:' + id;
  if (rule === 'identity-review') return 'kind:pair';
  if (rule === 'relation-candidate') return 'links:' + id;
  if (rule === 'news-review') return id === 'failed' ? 'kind:failed' : 'kind:articles';
  return null;
}
/** Whether a decision holds what was asked for. */
export const reviewHolds = (decision: ReviewDecision, focus: string): boolean => decision.key === focus || focus === 'kind:' + decision.kind
  || decision.items.some((item) => item.ref === focus || (item.objectId !== undefined && (item.ref.startsWith('link:') ? focus === 'links:' + item.objectId : focus === 'record:' + item.objectId)));

/** One request answers at most this many records; the view sends larger groups in steps. */
export const REVIEW_STEP = 25;

const REF = /^(record|pair|link|article):[^\s]{1,280}$/;
const refuse = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
function list(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value) || !value.length) throw refuse('Nothing was chosen.');
  if (value.length > REVIEW_STEP) throw refuse(`Send at most ${REVIEW_STEP} answers at a time.`);
  return value.map((entry) => {
    const row = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
    if (typeof row.ref !== 'string' || !REF.test(row.ref)) throw refuse('Unknown item.');
    if (row.answer !== 'yes' && row.answer !== 'no' && row.answer !== 'later') throw refuse('Unknown answer.');
    return row;
  });
}
const optional = (value: unknown) => typeof value === 'string' && value ? value.slice(0, 1000) : undefined;
/** Answers from a request body: known items, known answers, at most one step. */
export const requireReviewAnswers = (value: unknown): ReviewAnswerInput[] => list(value).map((row) => ({ ref: row.ref as string, answer: row.answer as ReviewAnswer, sourceOnly: row.sourceOnly === true, note: optional(row.note) }));
export const requireReviewReceipts = (value: unknown): ReviewReceipt[] => list(value).map((row) => ({ ref: row.ref as string, answer: row.answer as ReviewAnswer, mergeId: optional(row.mergeId), relationId: optional(row.relationId), candidateId: optional(row.candidateId) }));
