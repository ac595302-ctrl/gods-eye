import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const SHOWN = 12, LARGEST = 64 * 1024 * 1024;

/** The first pages of a kept PDF, drawn one after the other as pictures. The document and its worker leave with the view. */
export default function PdfPages({ url, bytes, name }: { url: string; bytes: number; name: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ drawn: number; total: number; error?: string }>({ drawn: 0, total: 0 });
  useEffect(() => {
    const owner = new AbortController(), box = host.current!;
    let task: ReturnType<typeof getDocument> | undefined;
    void (async () => {
      try {
        if (bytes > LARGEST) throw Error('This PDF is too large to show here. Restore it to open it.');
        const response = await fetch(url, { credentials: 'same-origin', signal: owner.signal });
        if (!response.ok) throw Error('This PDF could not be read.');
        task = getDocument({ data: new Uint8Array(await response.arrayBuffer()), isEvalSupported: false });
        const pdf = await task.promise, width = Math.max(240, Math.min(900, box.clientWidth || 600)), scale = Math.min(2, window.devicePixelRatio || 1);
        for (let number = 1; number <= Math.min(SHOWN, pdf.numPages) && !owner.signal.aborted; number++) {
          const page = await pdf.getPage(number), viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width * scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
          canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `${name}, page ${number}`);
          await page.render({ canvas, viewport }).promise;
          page.cleanup();
          if (owner.signal.aborted) return;
          box.append(canvas);
          setState({ drawn: number, total: pdf.numPages });
        }
      } catch (reason) {
        if (!owner.signal.aborted) setState(value => ({ ...value, error: reason instanceof Error && /^This PDF/.test(reason.message) ? reason.message : 'This PDF could not be read.' }));
      } finally { void task?.destroy(); task = undefined; }
    })();
    return () => { owner.abort(); void task?.destroy(); box.replaceChildren(); };
  }, [url, bytes, name]);
  return <>
    <div className="pdf-pages" ref={host} />
    {state.error ? <p role="alert">{state.error}</p> : !state.drawn ? <p role="status">Reading the PDF…</p>
      : state.total > SHOWN && state.drawn >= SHOWN ? <p>These are the first {SHOWN} of {state.total} pages.</p> : null}
  </>;
}
