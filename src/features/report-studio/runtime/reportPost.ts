import { sentenceUnits } from '../../../shared/wordLines';
import { postLength } from '../../external-apps/shared/posting';
import type { StudioReport } from '../contracts/report';
import { mapPictureCitation, readReportMapPicture, type MapPictureReference } from './reportMapPictures';
import { isSituationCard, savedSituationPins } from './reportCard';
import { reportDrawingReader } from './reportScenes';
import { reportMessageMarkdown, reportPlainText, reportPublicSources } from './reportPublish';

export type PostPicture = { kind: 'map'; label: string; alt: string; ref: MapPictureReference }
  | { kind: 'drawing'; label: string; code: string };

/** Only pictures actually placed in this document are offered. A map is
 * chosen first even when the situation card precedes it in the report. */
export function postPictures(report: StudioReport): PostPicture[] {
  const maps = new Map<string, PostPicture>(), drawings = new Map<string, PostPicture>();
  for (const match of report.answer.matchAll(/(^|\n)[ \t]*```([\w+-]*)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```|!\[([^\]\n]{1,300})\]\(([^\s<>]{1,4000})\)/g)) {
    const [, , kind, code, alt, url] = match;
    if (kind === 'godseye-scene' && !drawings.has(code) && drawings.size < 40) {
      if (isSituationCard(code) && !savedSituationPins(report).length) continue;
      drawings.set(code, { kind: 'drawing', code, label: isSituationCard(code) ? 'Situation card' : 'Drawing ' + (drawings.size + 1) });
    } else if (url && !maps.has(url)) {
      const ref = mapPictureCitation(url, report.citations, report.mapEvidence);
      if (!ref) continue;
      const time = Date.parse(ref.citation.date || '');
      const stamp = Number.isFinite(time) ? ' · ' + new Date(time).toLocaleString(undefined, {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
      }) : '';
      maps.set(url, { kind: 'map', ref, alt, label: 'Map ' + (maps.size + 1) + stamp });
    }
  }
  return [...maps.values(), ...drawings.values()];
}

/** One selected picture per explicit clipboard action. Never open a site here.
 * Reading a list, changing accounts or drafting text does no clipboard work. */
export async function postPictureBlob(report: StudioReport, picture: PostPicture, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const current = postPictures(report).find(item => item.kind === 'map'
    ? picture.kind === 'map' && item.ref.citation.image === picture.ref.citation.image && item.ref.pin.objectId === picture.ref.pin.objectId
    : picture.kind === 'drawing' && item.code === picture.code);
  if (!current) throw Error('The selected picture is no longer in this report.');
  if (current.kind === 'map') {
    const { bytes } = await readReportMapPicture(current.ref, signal);
    signal.throwIfAborted();
    return new Blob([bytes], { type: 'image/png' });
  }
  const { bytes } = await reportDrawingReader(report, signal)(current.code);
  signal.throwIfAborted();
  return new Blob([bytes as BlobPart], { type: 'image/png' });
}

export type ThreadPost = { key: number; text: string; links: string[]; picture: number };
export type ThreadDraft = { posts: ThreadPost[]; more: boolean; nextKey: number };
export const MAX_THREAD_DRAFTS = 12;

/** A short first draft uses the report's own words. Each operator check and
 * its headline travel together. An oversized sentence stays whole for review. */
export function reportThread(report: StudioReport, limit: number, pictures: number): ThreadDraft {
  const posts: ThreadPost[] = [];
  const links = new Map(reportPublicSources(report).filter(item => item.url).map(item => [item.id, item.url!]));
  let more = false;
  const add = (text: string, urls: string[]) => {
    const prior = posts.at(-1);
    if (prior && postLength('x', prior.text) + 2 + postLength('x', text) <= limit) {
      prior.text += '\n\n' + text;
      prior.links = [...new Set([...prior.links, ...urls])];
    } else if (posts.length < MAX_THREAD_DRAFTS) {
      posts.push({ key: posts.length, text, links: urls, picture: pictures > 0 && !posts.length ? 0 : -1 });
    } else more = true;
  };
  add((report.style?.format === 'opinion' ? 'Opinion · ' : '') + reportMessageMarkdown(report.title), []);
  const situation = savedSituationPins(report).length > 0;
  let section = '';
  for (const raw of report.answer.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('|') || line.startsWith('![')) continue;
    const heading = line.match(/^#{1,6}\s+(.+)/);
    if (heading) { section = heading[1].trim(); continue; }
    if (situation && (section === 'Source revisions' || section === 'Area and method' ||
        /^(?:Live Geo Feed snapshot ·|Map replay changes|Captured |Camera centre |Layer controls on at capture|The picture records|Saved situation ·)/.test(line))) continue;
    const urls = [...new Set([...line.matchAll(/\[(C\d+)\]/g)].map(match => links.get(match[1])).filter((url): url is string => !!url))];
    let text = reportPlainText(line.replace(/^[-*]\s+/, ''));
    if (!text) continue;
    if (situation && section === 'Reported in the area' && !text.startsWith('No other matching stories')) text = 'Reported · ' + text;
    if (situation && section === 'What we know') text = text.replace(/^Verified\. /, 'Verified by the operator · ');
    const units = situation || postLength('x', text) <= limit ? [text] : sentenceUnits(text);
    for (const unit of units) {
      if (unit.trim()) add(unit.trim(), urls);
      if (more) break;
    }
    if (more) break;
  }
  return { posts, more, nextKey: posts.length };
}

/** Amend a single draft by its stable key. Never re-split someone’s edits. */
export function updateThread(draft: ThreadDraft, key: number, change: Partial<Pick<ThreadPost, 'text' | 'picture'>>): ThreadDraft {
  return { ...draft, posts: draft.posts.map(post => post.key === key ? { ...post, ...change } : post) };
}
export function appendToThread(draft: ThreadDraft): ThreadDraft {
  return { ...draft, nextKey: draft.nextKey + 1, posts: [...draft.posts, { key: draft.nextKey, text: '', links: [], picture: -1 }] };
}
export function removeFromThread(draft: ThreadDraft, key: number): ThreadDraft {
  return draft.posts.length > 1 ? { ...draft, posts: draft.posts.filter(post => post.key !== key) } : draft;
}
export function threadProblems(draft: ThreadDraft, limit: number) {
  return draft.posts.flatMap((post, index) => !post.text.trim() || postLength('x', post.text) > limit ? [index + 1] : []);
}
