import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ItemPreview, PreviewFile } from '../../../shared/itemPreview';
import { originalContentUrl } from '../../../platform/workspace/client/originalClient';

const PdfPages = lazy(() => import('../../../platform/workspace/ui/PdfPages'));
/** A small copy made on this computer; it also opens formats that the window cannot draw (HEIC, TIFF). */
export const originalThumbUrl = (id: string) => `/api/lens/originals/${encodeURIComponent(id)}/thumb`;
const DRAWN = /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/;

function Picture({ file, image, name }: { file?: PreviewFile; image?: string; name: string }) {
  const [source, setSource] = useState(image ?? (file && DRAWN.test(file.mimeType) ? originalContentUrl(file.id) : file ? originalThumbUrl(file.id) : ''));
  const [size, setSize] = useState('');
  if (!source) return <p>This picture could not be shown. Restore it to open it.</p>;
  return <figure className="trash-preview-picture">
    <img src={source} alt={name} decoding="async" onLoad={event => setSize(event.currentTarget.src.endsWith('/thumb') ? '' : `${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`)}
      onError={() => setSource(file && source !== originalThumbUrl(file.id) ? originalThumbUrl(file.id) : '')} />
    {size && <figcaption>{size}</figcaption>}
  </figure>;
}

function Content({ value, name }: { value: ItemPreview; name: string }) {
  const { file } = value;
  const own = <>
    {value.show === 'picture' && <Picture file={file} image={value.image} name={name} />}
    {value.show === 'audio' && file && <audio controls preload="metadata" src={originalContentUrl(file.id)} aria-label={name} />}
    {value.show === 'video' && file && <video controls preload="metadata" src={originalContentUrl(file.id)} aria-label={name} />}
    {value.show === 'pdf' && file && <Suspense fallback={<p role="status" className="ge-late">Reading the PDF…</p>}><PdfPages url={originalContentUrl(file.id)} bytes={file.bytes} name={name} /></Suspense>}
    {value.show === 'text' && (value.code ? <pre>{value.text}</pre> : <div className="trash-preview-text">{value.text}</div>)}
    {value.show === 'table' && value.rows && <div className="trash-preview-table"><table>
      <thead><tr>{value.rows[0].map((cell, column) => <th key={column} scope="col">{cell}</th>)}</tr></thead>
      <tbody>{value.rows.slice(1).map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody></table></div>}
    {value.show === 'chat' && value.turns?.map((turn, index) => <section className="trash-preview-turn" key={index}><h3>{turn.question}</h3>{turn.answer && <div className="trash-preview-text">{turn.answer}</div>}</section>)}
    {value.show === 'names' && <ul className="trash-preview-names">{value.names?.map(entry => <li key={entry}>{entry}</li>)}</ul>}
    {value.show === 'fields' && <>
      {value.image && <Picture image={value.image} name={name} />}
      {value.text && <div className="trash-preview-text">{value.text}</div>}
      {value.fields && <dl>{value.fields.map((field, index) => <div key={index}><dt>{field.name}</dt><dd>{field.value}</dd></div>)}</dl>}
    </>}
  </>;
  return <>{own}{value.note && <p className={value.show === 'none' ? 'trash-preview-none' : 'trash-preview-note'}>{value.note}</p>}</>;
}

/** One item in Trash, opened beside the list (21 Dec 2026): what it holds, then Restore or Delete forever. It is read
 * when it opens; the picture, sound or PDF is read from the kept file itself. */
export default function TrashPreview({ name, meta, load, onClose, children }: { name: string; meta: string; load(signal: AbortSignal): Promise<ItemPreview>; onClose(): void; children: ReactNode }) {
  const [state, setState] = useState<{ value?: ItemPreview; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  const read = useRef(load);
  read.current = load;
  useEffect(() => {
    const owner = new AbortController();
    read.current(AbortSignal.any([owner.signal, AbortSignal.timeout(20_000)])).then(value => { if (!owner.signal.aborted) setState({ value }); },
      reason => { if (!owner.signal.aborted) setState({ error: reason instanceof Error && reason.message ? reason.message : 'This item could not be read.' }); });
    return () => owner.abort();
  }, [attempt]);
  return <section className="trash-preview" aria-label={`Preview of ${name}`}>
    <header><div><h2>{name}</h2><small>{meta}</small></div>
      <button type="button" className="recycle-bin-icon" onClick={onClose} aria-label="Close preview" title="Close preview"><X size={15} aria-hidden="true" /></button></header>
    <div className="trash-preview-body" tabIndex={0} role="group" aria-label="What this item holds">
      {state.error ? <div><p role="alert">{state.error}</p><button type="button" className="ge-btn ge-btn-small" onClick={() => { setState({}); setAttempt(value => value + 1); }}>Retry preview</button></div> : state.value ? <Content value={state.value} name={name} /> : <p role="status">Reading…</p>}
    </div>
    <footer>{children}</footer>
  </section>;
}
