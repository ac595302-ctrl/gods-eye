import type React from 'react';
import { Paperclip, Search } from 'lucide-react';
import { REPORT_FORMATS, type ReportFormatId, type ReportStyle } from '../runtime/reportFormats';

/** The first screen of a new report (owner, 25 Dec 2026: easy for a person who has never used the app). It asks one
 * thing, what kind of report, with a small drawing of each page; then the material, then the question in the message bar.
 * Choosing runs nothing. */
type Bar = [x: number, y: number, width: number, height?: number, strong?: boolean];
const lines = (x: number, y: number, widths: number[], step = 5): Bar[] => widths.map((width, index) => [x, y + index * step, width]);
/** Each page as bars: what stands where in that kind of report. */
const PAGES: Record<ReportFormatId, Bar[]> = {
  report: [[6, 7, 26, 4, true], ...lines(6, 15, [32, 32, 24]), [6, 32, 5, 14, true], [14, 38, 5, 8], [22, 27, 5, 19, true], [30, 34, 5, 12]],
  breaking: [[6, 17, 32, 5, true], [6, 25, 20, 5, true], ...lines(6, 35, [32, 22])],
  news: [[6, 7, 32, 5, true], [6, 15, 32, 13], ...lines(6, 33, [32, 28, 22, 15])],
  live: [[6, 7, 24, 4, true], ...[17, 28, 39].flatMap((y): Bar[] => [[6, y, 5, 5, true], [15, y, 23], [15, y + 5, 16]])],
  explainer: [[6, 7, 20, 4, true], ...lines(6, 14, [32, 26]), [6, 27, 14, 3, true], ...lines(6, 32, [32, 22]), [6, 44, 17, 3, true]],
  analysis: [[6, 7, 30, 4, true], ...lines(6, 15, [32, 32]), [6, 27, 14, 20], [24, 27, 14, 20, true]],
  'company-brief': [[6, 7, 18, 4, true], ...[17, 25, 33, 41].flatMap((y): Bar[] => [[6, y, 15], [29, y, 9, 3, true]])],
  memo: [[6, 7, 32, 12, true], ...[26, 34, 42].flatMap((y): Bar[] => [[6, y, 4, 4, true], [14, y, 24]])],
  opinion: [[6, 7, 6, 8, true], [15, 7, 6, 8, true], ...lines(6, 21, [32, 32, 27, 32, 18])],
};
const Page = ({ id }: { id: ReportFormatId }) => <svg viewBox="0 0 44 54" width="44" height="54" aria-hidden="true">
  <rect className="studio-page-sheet" x=".5" y=".5" width="43" height="53" rx="6" />
  {PAGES[id].map(([x, y, width, height = 2.4, strong], index) => <rect key={index} className={strong ? 'studio-page-strong' : undefined} x={x} y={y} width={width} height={height} rx={Math.min(1.2, height / 2)} />)}
</svg>;

const STARTERS = ['Summarize source material', 'Compare findings and sources', 'Build a source-backed timeline'];

export default function ReportStart({ style, onStyle, disabled, choices, onAttach, onIntelSearch, onStarter }: {
  style: ReportStyle; onStyle(style: ReportStyle): void; disabled: boolean;
  /** Voice and depth of research, for a person who wants to change them. */
  choices: React.ReactNode;
  onAttach(): void; onIntelSearch(): void; onStarter(text: string): void;
}) {
  const choose = (event: React.KeyboardEvent) => {
    const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
    if (!step || disabled) return;
    event.preventDefault();
    const at = REPORT_FORMATS.findIndex(item => item.id === style.format), next = REPORT_FORMATS[(at + step + REPORT_FORMATS.length) % REPORT_FORMATS.length];
    onStyle({ ...style, format: next.id });
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-format="${next.id}"]`)?.focus({ preventScroll: false });
  };
  return <section className="studio-start" aria-label="Start a report">
    <h3>What should this report cover?</h3>
    <p>Choose a kind of report. Then write your question in the bar below. Review the draft against its sources and citations. Check any claims without clear support before sharing.</p>
    <div className="studio-start-kinds" role="radiogroup" aria-label="Kind of report" onKeyDown={choose}>
      {REPORT_FORMATS.map(item => <button key={item.id} type="button" role="radio" data-format={item.id} aria-checked={style.format === item.id} tabIndex={style.format === item.id ? 0 : -1} disabled={disabled} onClick={() => onStyle({ ...style, format: item.id })}>
        <Page id={item.id} /><span><strong>{item.label}</strong><small>{item.hint}</small></span>
      </button>)}
    </div>
    <div className="studio-start-more">
      {choices}
      <div className="studio-start-actions"><button type="button" onClick={onAttach}><Paperclip size={15} aria-hidden="true" />Attach sources</button><button type="button" onClick={onIntelSearch}><Search size={15} aria-hidden="true" />From Intel Search</button></div>
    </div>
    <ul aria-label="Questions to start with">{STARTERS.map(text => <li key={text}><button type="button" onClick={() => onStarter(text)}>{text}</button></li>)}</ul>
  </section>;
}
