/** The list an article was opened from (owner, 18 Dec 2026: the reader had "no way on"). The reader asks for the stories
 * before and after the one it shows. Lists live in this page only: a window kept over a restart simply has no list. */
import type {NewsReference} from '../shared/newsHandoff';
export interface ReadingItem { canonicalArticleId?:string;canonicalRevisionId?:string;newsReference?:NewsReference;id?: string; title?: string; link?: string; url?: string; image?: string | null; source?: string; pubDate?: string; /** Its text came with it (an email): nothing is read from its address. */ preParsed?: boolean }
interface ReadingList { label: string; items: readonly ReadingItem[]; onOpen?: (item: ReadingItem) => void }
export interface ReadingPlace { id: number; label: string; index: number; count: number; previous?: ReadingItem; next?: ReadingItem; onOpen?: (item: ReadingItem) => void }

const KEPT = 6;
const lists = new Map<number, ReadingList>();
let last = 0;
export const readingKey = (item: ReadingItem | null | undefined) => {
  const articleId=item?.canonicalArticleId||item?.newsReference?.articleId,revisionId=item?.canonicalRevisionId||item?.newsReference?.revisionId;
  return articleId&&revisionId?JSON.stringify([articleId,revisionId]):item?.link||item?.url||item?.id||'';
};

/** Returns the list's number for the reader window, or undefined when the article is not one of two or more. */
export function startReadingList<T extends ReadingItem>(label: string, items: readonly T[], opened: T, onOpen?: (item: T) => void) {
  const key = readingKey(opened);
  if (!key || items.length < 2 || !items.some(item => readingKey(item) === key)) return undefined;
  last += 1;
  lists.set(last, { label, items: [...items], onOpen: onOpen as ReadingList['onOpen'] });
  while (lists.size > KEPT) lists.delete(lists.keys().next().value!);
  return last;
}

export function readingPlace(id: unknown, item: ReadingItem | null | undefined): ReadingPlace | null {
  const list = typeof id === 'number' ? lists.get(id) : undefined, key = readingKey(item);
  if (!list || !key) return null;
  const index = list.items.findIndex(entry => readingKey(entry) === key);
  if (index < 0) return null;
  return { id: id as number, label: list.label, index, count: list.items.length, previous: list.items[index - 1], next: list.items[index + 1], onOpen: list.onOpen };
}
