import { useEffect, useRef } from 'react';

const squash = (text: string) => text.replace(/[\s ]+/g, ' ').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").trim().toLocaleLowerCase();

/** Opened to check a figure: scroll the publisher text to the first passage that holds it and mark that passage. Once per
 * request, so a later text update or the reader's own scrolling is not overridden. A figure that is not in the shown text
 * leaves the view as it is. */
export function useReaderFocus(articleRoot: React.RefObject<HTMLDivElement | null>, focus: { figure?: unknown; sentence?: unknown; passage?: unknown }, contentKey: string | undefined, parsed: boolean) {
  useReaderPassage(articleRoot, typeof focus.passage === 'string' ? focus.passage : '', contentKey, parsed && !focus.figure);
  const figure = typeof focus.figure === 'string' ? focus.figure.trim() : '', sentence = typeof focus.sentence === 'string' ? squash(focus.sentence).slice(0, 60) : '';
  const done = useRef('');
  useEffect(() => {
    const request = figure + '\u0000' + sentence;
    if (!figure || !parsed || !contentKey || done.current === request) return;
    let marked: HTMLElement | null = null, cleared: number | undefined, stopSettling: number | undefined, settle: ResizeObserver | undefined, frame = 0, gone = false;
    // The matcher loads only when a figure is opened, so the Reader's first view does not carry it.
    void import('../../../shared/figureClaims').then(({ figureInText }) => { if (!gone) frame = requestAnimationFrame(() => {
      const blocks = Array.from(articleRoot.current?.querySelectorAll<HTMLElement>('.prose p, .prose li, .prose blockquote, .prose td, .prose h2, .prose h3') || []);
      const holding = blocks.filter(block => figureInText(figure, block.textContent || '').found);
      const best = (sentence && holding.find(block => squash(block.textContent || '').includes(sentence))) || holding[0];
      if (!best) return;
      done.current = request; marked = best;
      best.classList.add('reader-guide-target');
      best.scrollIntoView({ block: 'center', behavior: 'instant' });
      // Pictures above the passage load after this and push it down: keep it in view while the page settles (at most
      // 4 s), and stop at once when the reader scrolls, clicks or types.
      const root = articleRoot.current, content = root?.querySelector<HTMLElement>('.prose');
      if (root && content && typeof ResizeObserver === 'function') {
        settle = new ResizeObserver(() => best.scrollIntoView({ block: 'center', behavior: 'instant' }));
        settle.observe(content);
        const stop = () => { settle?.disconnect(); for (const kind of ['wheel', 'touchstart', 'pointerdown', 'keydown']) root.removeEventListener(kind, stop); };
        for (const kind of ['wheel', 'touchstart', 'pointerdown', 'keydown']) root.addEventListener(kind, stop, { once: true, passive: true });
        stopSettling = window.setTimeout(stop, 4_000);
      }
      cleared = window.setTimeout(() => best.classList.remove('reader-guide-target'), 12_000);
    }); });
    return () => { gone = true; cancelAnimationFrame(frame); if (cleared) clearTimeout(cleared); if (stopSettling) clearTimeout(stopSettling); settle?.disconnect(); marked?.classList.remove('reader-guide-target'); };
  }, [articleRoot, figure, sentence, contentKey, parsed]);
}

/** Opened at a quoted passage (citation checks, 7 Dec 2026): scroll to the block that holds it and mark the exact words
 * with the browser's highlight registry, which paints over the text without changing the page's elements. The mark stays
 * until the Reader closes or opens another passage. A passage that is not in the shown text leaves the view as it is. */
function useReaderPassage(articleRoot: React.RefObject<HTMLDivElement | null>, passage: string, contentKey: string | undefined, parsed: boolean) {
  const done = useRef('');
  useEffect(() => {
    const wanted = passage.trim();
    if (!wanted || !parsed || !contentKey || done.current === wanted) return;
    let frame = 0, gone = false;
    // The Reader may be drawn into a pop-out window: use that window's document and highlight registry.
    const view = (articleRoot.current?.ownerDocument?.defaultView || globalThis) as unknown as { CSS?: { highlights?: Map<string, unknown> }; Highlight?: new (...ranges: Range[]) => unknown };
    const registry = view.CSS?.highlights;
    void import('../../../shared/citationIntegrity').then(({ checkQuote }) => { if (!gone) frame = requestAnimationFrame(() => {
      const blocks = Array.from(articleRoot.current?.querySelectorAll<HTMLElement>('.prose p, .prose li, .prose blockquote, .prose td, .prose h2, .prose h3') || []);
      // The passage may be one sentence of a block or run across two; try the whole passage, then its first sentence.
      const firstSentence = wanted.split(/(?<=[.!?]["\u201d]?)\s+/)[0] || wanted;
      let block: HTMLElement | undefined, found: ReturnType<typeof checkQuote> | undefined;
      for (const candidate of [wanted, firstSentence]) {
        for (const item of blocks) { const result = checkQuote(candidate, item.textContent || ''); if (result.verdict === 'exact') { block = item; found = result; break; } }
        if (block) break;
      }
      if (!block || !found || found.start === undefined || found.end === undefined) return;
      done.current = wanted;
      block.scrollIntoView({ block: 'center', behavior: 'instant' });
      const HighlightType = view.Highlight, doc = block.ownerDocument;
      if (!registry || !HighlightType) { block.classList.add('reader-guide-target'); return; }
      const range = doc.createRange();
      const walker = doc.createTreeWalker(block, 4 /* NodeFilter.SHOW_TEXT */);
      let offset = 0, startSet = false;
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        const length = node.data.length;
        if (!startSet && found.start < offset + length) { range.setStart(node, found.start - offset); startSet = true; }
        if (startSet && found.end <= offset + length) { range.setEnd(node, found.end - offset); break; }
        offset += length;
      }
      if (startSet) registry.set('reader-quote', new HighlightType(range));
    }); });
    return () => { gone = true; cancelAnimationFrame(frame); registry?.delete('reader-quote'); };
  }, [articleRoot, passage, contentKey, parsed]);
}
