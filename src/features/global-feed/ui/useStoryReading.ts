import {useEffect, useRef, useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {sentencesWithFigures, type FigureSentence} from '../../../shared/figureClaims';
import {getReaderBundle} from '../../../utils/readerPrefetch';
import {readerBundleText} from '../../../utils/readerBundleText';
import {articlesToRead, documentsIn, type StoryDocument} from './coverageSides';

/** One report of a publisher, read in full or not. `text` is empty when the article could not be read here, or is so long
 * (a day's live page) that it is not kept whole: nothing is then said about what it leaves out. */
export type ReadReport = {publisher: string; article: Article; text: string; from: 'article' | 'summary' | 'none'; sentences: FigureSentence[]; documents: StoryDocument[]};
type Source = {publisher: string; bucket: string; article: Article};
/** Articles read by one press, and in one story altogether; the longest text that is kept for the comparison. */
const PRESS = 12, STORY = 36, LONGEST = 60_000;

/** The full articles of one story, read when the person asks for it (free: the Reader fetches the page, no model). What the
 * sides name and leave out, the figures and the documents all come from this one reading. Owner: the open story page.
 * Bound: 36 texts of 60,000 characters (4.3 MB at the very most; 12 usual articles are about 150 KB). They go with the page,
 * and a reading that is under way stops. */
export function useStoryReading(sources: Source[]) {
  const [reports, setReports] = useState<ReadonlyMap<string, ReadReport>>(() => new Map()), [reading, setReading] = useState(0);
  const owner = useRef<AbortController | null>(null);
  useEffect(() => () => owner.current?.abort(), []);
  const next = articlesToRead(sources.filter(source => /^https?:/.test(source.article.link || '') && !reports.has(source.publisher)), Math.min(PRESS, STORY - reports.size));
  const read = async () => {
    if (!next.length) return;
    owner.current?.abort(); const controller = owner.current = new AbortController(), done = new Map<string, ReadReport>();
    setReading(next.length);
    let at = 0;
    await Promise.all(Array.from({length: 3}, async () => {
      for (let source = next[at++]; source; source = next[at++]) {
        const {article, publisher} = source;
        let text = '', documents: StoryDocument[] = [];
        try {
          const bundle = await getReaderBundle({url: article.link, title: article.title, source: publisher, contentSnippet: article.contentSnippet}, controller.signal), found = readerBundleText(bundle);
          if (found.state === 'read') { text = found.text; documents = documentsIn(String((bundle?.parsed as {htmlContent?: string} | undefined)?.htmlContent || ''), article.link); }
        } catch { if (controller.signal.aborted) return; }
        const sentences = text ? sentencesWithFigures(text, 3) : sentencesWithFigures(article.contentSnippet || '', 2);
        done.set(publisher, {publisher, article, text: text.length > LONGEST ? '' : text, from: text ? 'article' : sentences.length ? 'summary' : 'none', sentences, documents});
      }
    }));
    if (controller.signal.aborted) return;
    setReports(current => new Map([...current, ...done])); setReading(0);
  };
  return {reports, reading, next: next.length, read};
}
