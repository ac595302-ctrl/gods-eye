import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { PARITY_STEP_TEXT, SHEET_PARITY, functionScore, parityScore, type FunctionScore, type ParityArea, type ParityItem, type ParityStatus, type SuiteFunctions } from '../parity/sheetParity';
import { sheetShortcuts } from './sheetShortcuts';

/** The Sheet's Help panel (F-407 C1c): its keys, and what works like both office suites today, with the measured score
 * (plan §13). It opens over the grid from the Help menu and closes with Esc or ×; nothing here changes the sheet. */

export type SheetHelpView = 'keys' | 'parity';

const STATUS_TEXT: Record<ParityStatus, string> = { works: 'Works', partly: 'Partly', 'not-yet': 'Not yet' };
const AREAS: ParityArea[] = ['Cells and editing', 'Selection and moving', 'Formulas', 'Formatting', 'Data', 'Files and saving', 'Working with others'];

type Published = { excel: SuiteFunctions; sheets: SuiteFunctions; retrieved: string };

export function SheetHelp({ view, mac, functions, onClose }: { view: SheetHelpView; mac: boolean; functions: readonly string[]; onClose(): void }) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => { close.current?.focus({ preventScroll: true }); }, [view]);
  const title = view === 'keys' ? 'Keyboard shortcuts' : 'Works like Excel and Google Sheets';
  return (
    <div className="ge-sheet-help" role="dialog" aria-labelledby={titleId}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
      <header>
        <h2 id={titleId}>{title}</h2>
        <button ref={close} type="button" className="ge-sheet-help-close" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}><X size={15} /></button>
      </header>
      <div className="ge-sheet-help-body">
        {view === 'keys' ? <Shortcuts mac={mac} /> : <Parity functions={functions} />}
      </div>
    </div>
  );
}

function Shortcuts({ mac }: { mac: boolean }) {
  return (
    <>
      {sheetShortcuts(mac).map(group => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <dl className="ge-sheet-help-keys">
            {group.items.map(item => (
              <div key={item.keys + item.does}>
                <dt><kbd>{item.keys}</kbd></dt>
                <dd>{item.does}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}

function Parity({ functions }: { functions: readonly string[] }) {
  const [published, setPublished] = useState<Published | 'failed' | null>(null);
  useEffect(() => {
    let live = true;
    import('../parity/suiteFunctions.json')
      .then(module => { if (live) setPublished({ excel: module.default.excel.functions, sheets: module.default.sheets.functions, retrieved: module.default.retrieved }); })
      .catch(() => { if (live) setPublished('failed'); });
    return () => { live = false; };
  }, []);
  const score = parityScore();
  const suites: FunctionScore[] = published && published !== 'failed' && functions.length
    ? [functionScore('Excel', published.excel, functions), functionScore('Google Sheets', published.sheets, functions)]
    : [];
  return (
    <>
      <section className="ge-sheet-help-score">
        <p><strong>Daily features:</strong> {score.works} of {score.total} work, {score.partly} partly, {score.notYet} not yet.</p>
        {published === null || !functions.length ? <p>Counting functions…</p>
          : published === 'failed' ? <p>The function lists could not be read.</p>
          : <p><strong>Functions:</strong> {suites.map(suite => `${suite.built} of ${suite.total} ${suite.suite}`).join(' · ')}. A file that uses one not here yet keeps the value it saved.</p>}
        <p className="ge-sheet-help-quiet">Measured against both suites' public documentation; each “works” has a test.</p>
      </section>
      {AREAS.map(area => (
        <section key={area}>
          <h3>{area}</h3>
          <ul className="ge-sheet-help-parity">
            {SHEET_PARITY.filter(item => item.area === area).map(item => (
              <li key={item.feature} data-status={item.status}>
                <span className="ge-sheet-help-status">{STATUS_TEXT[item.status]}</span>
                <span>{item.feature}{detail(item) && <small>{detail(item)}</small>}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {suites.map(suite => <MissingFunctions key={suite.suite} score={suite} />)}
    </>
  );
}

/** The small line under a feature: what is missing or kept today, then when it is planned. */
function detail(item: ParityItem): string {
  return [item.note, item.status === 'works' || !item.step ? '' : PARITY_STEP_TEXT[item.step]].filter(Boolean).join(' ');
}

function MissingFunctions({ score }: { score: FunctionScore }) {
  const byCategory = new Map<string, string[]>();
  for (const item of score.missing) byCategory.set(item.category, [...(byCategory.get(item.category) ?? []), item.name]);
  return (
    <details className="ge-sheet-help-missing">
      <summary>{score.suite} functions not here yet ({score.missing.length})</summary>
      {[...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([category, names]) => (
        <p key={category}><strong>{category}:</strong> {names.join(', ')}</p>
      ))}
    </details>
  );
}
