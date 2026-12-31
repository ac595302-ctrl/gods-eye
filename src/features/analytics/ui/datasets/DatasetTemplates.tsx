import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { AlignLeft, ArrowLeft, ArrowUpRight, BarChart3, Bell, Columns2, Download, FileSpreadsheet, Globe, HardDrive, Landmark, LineChart, Table2, Upload } from 'lucide-react';
import { datasetClient, type StagedOriginal } from '../../../../platform/datasets/client/datasetClient';
import type { DatasetColumn, DatasetGraph, DatasetPreview, DatasetSource, DatasetSummary, LiveDataset } from '../../../../platform/datasets/shared/datasetContract';
import { DATASET_LIMITS } from '../../../../platform/datasets/shared/datasetVocabulary';
import {
  DATASET_TEMPLATES, datasetTemplate, matchTemplateTable, tableMatchReady, templateAlertRules, templateAlertSlots, templateCreateInput, templateKey, templatePlacesLink, templateReport, templateTable, templateUses,
  type DatasetTemplate, type TableMatch, type TemplateAlert, type TemplateTable, type TemplateTableSetup,
} from '../../../../platform/datasets/shared/datasetTemplates';
import { templateWorkbook, templateWorkbookName } from '../../../../platform/datasets/shared/datasetTemplateWorkbook';
import { isPlacesRef } from '../../../../platform/datasets/shared/datasetPlaces';
import { useAppStore } from '../../../../store/useAppStore';
import { plural } from './datasetFormat';

/**
 * Starting live data from a template (F-407 Phase B). The gallery shows what each template needs and what it makes; the
 * setup asks for one file (or a dataset the operator already has) per table, suggests which column plays each part and
 * lets the operator change any choice, then says exactly what "Set up" will make: the datasets, the first report, the
 * alert rules, and what Neural Map and World Map can use. Nothing is saved before "Set up"; Neural Map is previewed in the
 * dataset before anything is added. No model runs here.
 */
type Sensitivity = 'normal' | 'private' | 'local_only';
type Choice = 'upload' | 'file' | 'url' | 'filings' | 'existing';
type Draft =
  | { kind: 'none' }
  | { kind: 'file'; staged: StagedOriginal; source: DatasetSource; preview: DatasetPreview; chosen: Record<string, string | null>; name: string; sensitivity: Sensitivity }
  | { kind: 'existing'; dataset: LiveDataset; chosen: Record<string, string | null> };
type Part = { on: boolean; choice: Choice | null; draft: Draft; busy: string; error: string; url: string; everyMinutes: number; company: string };
/** placesFrom: the places list the dataset takes its points from, so the done screen knows whether a Neural Map node can
 * come from the template's places table (B2b). */
type SetUp = TemplateTableSetup & { created: boolean; placed: boolean; placesFrom?: string; placesRefused?: string };
type Done = { setups: Record<string, SetUp>; failed: { slot: string; error: string } | null; report: { id: string; title: string } | null; reportError: string; alerts: number; alertError: string };

const ACCEPT = '.csv,.tsv,.tab,.txt,.json,.xlsx,.xlsm';
const INTERVALS = [{ minutes: 60, label: 'Every hour' }, { minutes: 360, label: 'Every 6 hours' }, { minutes: 1440, label: 'Every day' }, { minutes: 10080, label: 'Every week' }];
const desktopFiles = () => (window as unknown as { desktopFiles?: { pathForFile(file: File): string } }).desktopFiles;
const liveColumns = (dataset: LiveDataset) => dataset.columns.filter(column => column.missingSince === undefined);
const columnsOf = (draft: Draft): DatasetColumn[] => draft.kind === 'file' ? draft.preview.columns : draft.kind === 'existing' ? liveColumns(draft.dataset) : [];
const SENSITIVITY_RANK: Record<Sensitivity, number> = { normal: 0, private: 1, local_only: 2 };
const sensitivityOf = (draft: Draft): Sensitivity => draft.kind === 'file' ? draft.sensitivity : draft.kind === 'existing' ? draft.dataset.grants.sensitivity : 'normal';

type PlacesPlan = { from: string; column: string; key: string; refused: string };
/** How each table takes its World Map points from the template's places table, as the form stands (B2). An existing
 * dataset keeps its own places choice: a template never changes a dataset it did not make. */
function placesPlans(template: DatasetTemplate, tables: TemplateTable[], parts: Record<string, Part>, matches: Record<string, TableMatch | null>): Record<string, PlacesPlan> {
  const mappings = Object.fromEntries(tables.flatMap(table => {
    const part = parts[table.slot], match = matches[table.slot];
    return part.on && part.draft.kind !== 'none' && match && tableMatchReady(match) ? [[table.slot, match.mapping]] : [];
  }));
  const out: Record<string, PlacesPlan> = {};
  for (const table of tables) {
    if (parts[table.slot].draft.kind !== 'file') continue;
    const link = templatePlacesLink(template, table.slot, mappings);
    if (!link) continue;
    const list = tables.find(item => item.slot === link.from)!;
    const tooNarrow = SENSITIVITY_RANK[sensitivityOf(parts[link.from].draft)] > SENSITIVITY_RANK[sensitivityOf(parts[table.slot].draft)];
    out[table.slot] = { ...link, refused: tooNarrow ? `${list.title} is readable by fewer people than ${table.title}, so it cannot give its points: give both the same “Who can read it”.` : '' };
  }
  return out;
}

const ready = (part: Part, match: TableMatch | null) => part.on && part.draft.kind !== 'none' && Boolean(match && tableMatchReady(match)) && (part.draft.kind !== 'file' || Boolean(part.draft.name.trim()));

/** Map uses depend on the file's columns, so the card names the columns they read instead of promising a layer. */
function mapsText(template: DatasetTemplate) {
  const nodes = [...new Set(template.graph.flatMap(slot => {
    const table = templateTable(template, slot);
    return table?.graph?.nodes.map(node => table.columns.find(column => column.slot === node.column)?.name ?? node.column) ?? [];
  }))];
  const or = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
  return [
    ...(nodes.length ? [`Neural Map nodes from ${or(nodes)}`] : []),
    ...(template.map.length ? [`World Map points from a latitude and a longitude${template.places?.length ? `, or from ${templateTable(template, template.places[0].from)?.title ?? 'a places table'} by port code` : ''}`] : []),
  ].join(' · ');
}

function alertText(alert: TemplateAlert, table: TemplateTable | undefined) {
  const name = (slot: string) => table?.columns.find(column => column.slot === slot)?.name ?? slot;
  const condition = alert.condition;
  if (condition.kind === 'health') return 'Tell me when the data needs attention: a new version waits for review, a check fails, new data is late or the source cannot be read.';
  if (condition.kind === 'threshold') return `Tell me when ${name(condition.column).toLowerCase()} goes ${condition.op} ${condition.value}.`;
  // The alert's own name says what moves ("Chokepoint transits fall"); the condition adds by how much.
  const what = alert.name.charAt(0).toLowerCase() + alert.name.slice(1);
  if (condition.kind === 'revised') return `Tell me when ${what}: a later “${name(condition.edition)}” gives ${condition.percent > 0 ? `a value more than ${condition.percent} % away from` : 'another value than'} the one before${condition.order !== condition.edition ? `, by “${name(condition.order)}”` : ''}.`;
  return `Tell me when ${what} ${condition.percent} % ${condition.direction === 'falls' ? 'below' : 'above'} the ${condition.days}-day average.`;
}

/** Saves bytes as a file in the window the button is in (a popped-out Analytics window has its own document). */
function saveBytes(event: MouseEvent<HTMLElement>, name: string, bytes: ArrayBuffer, type: string) {
  const doc = event.currentTarget.ownerDocument;
  const view = doc.defaultView ?? window;
  const url = view.URL.createObjectURL(new view.Blob([bytes], { type }));
  const link = doc.createElement('a');
  link.href = url; link.download = name;
  doc.body.appendChild(link); link.click(); link.remove();
  view.setTimeout(() => view.URL.revokeObjectURL(url), 1500);
}

/** What a report section shows first, for the card's preview: its first block's view, or text. */
function sectionKind(section: DatasetTemplate['report']['sections'][number]) {
  const block = section.blocks?.[0];
  if (!block) return { icon: <AlignLeft size={13} />, label: 'Text' };
  if (block.view === 'table') return { icon: <Table2 size={13} />, label: 'Table' };
  if (block.view === 'compare') return { icon: <Columns2 size={13} />, label: 'Comparison' };
  return block.chart?.kind === 'bar' ? { icon: <BarChart3 size={13} />, label: 'Bar chart' } : { icon: <LineChart size={13} />, label: 'Line chart' };
}

/** Owner, 11 Dec 2026: show the media, not rows of headers. A preview of what the template makes, drawn only from its
 * definition: the first report's title, its section headings with what each shows, and the alerts and public sources
 * it sets up. Map uses stay in the card's text, because they depend on the file's columns. It draws no figures and no curves: every number comes from the operator's file. */
function TemplatePreview({ template }: { template: DatasetTemplate }) {
  // A section kept for files without some columns repeats a heading; the preview names each heading once.
  const seen = new Set<string>();
  const sections = template.report.sections.filter(section => !seen.has(section.heading) && Boolean(seen.add(section.heading))).slice(0, 5);
  const more = new Set(template.report.sections.map(section => section.heading)).size - sections.length;
  return <figure className="live-data-template-preview" aria-label={`What ${template.title} makes`}>
    <figcaption><strong>{template.report.title}</strong><span>Report Studio</span></figcaption>
    <ol>{sections.map(section => {
      const kind = sectionKind(section);
      return <li key={section.heading}><span className="live-data-template-preview-kind" title={kind.label} aria-label={kind.label}>{kind.icon}</span><span>{section.heading}</span></li>;
    })}</ol>
    {more > 0 && <p className="live-data-template-preview-more">{plural(more, 'more section')}</p>}
    {(template.alerts.length > 0 || template.sources.length > 0) && <ul className="live-data-template-preview-uses" aria-label="Also sets up">
      {template.alerts.length > 0 && <li><Bell size={12} aria-hidden="true" />{plural(template.alerts.length, 'alert')}</li>}
      {template.sources.map(source => <li key={source.name}><Landmark size={12} aria-hidden="true" />{source.name}</li>)}
    </ul>}
  </figure>;
}

export function TemplateGallery({ onBack, onChoose }: { onBack(): void; onChoose(id: string): void }) {
  return <section className="live-data-setup" aria-label="Live data templates">
    <header className="live-data-subhead"><button type="button" className="analytics-text-button" onClick={onBack}><ArrowLeft size={15} />All live data</button></header>
    <div className="live-data-setup-intro"><h2>Start from a template</h2><p>A template knows what a kind of data holds: its columns, how rows are identified, the checks, and a first report, alerts and map uses. You bring the file; every figure comes from it.</p></div>
    <ul className="live-data-template-gallery" aria-label="Templates">{DATASET_TEMPLATES.map(template => {
      const tables = template.tables.map(table => `${table.title}${table.required ? '' : ' (optional)'}`).join(' · ');
      return <li key={template.id} className="live-data-template-card">
        <TemplatePreview template={template} />
        <div className="live-data-template-card-text">
          <h3>{template.title}</h3>
          <p>{template.summary}</p>
          <dl>
            <div><dt>You bring</dt><dd>{tables}</dd></div>
            {mapsText(template) && <div><dt>Maps</dt><dd>{mapsText(template)}</dd></div>}
            <div><dt>For</dt><dd>{template.audience.join(', ')}</dd></div>
          </dl>
        </div>
        <button type="button" className="analytics-primary" onClick={() => onChoose(template.id)} aria-label={`Use the ${template.title} template`}>Use this template</button>
      </li>;
    })}</ul>
  </section>;
}

export function TemplateSetup({ template, onBack, onOpenDataset }: {
  template: DatasetTemplate; onBack(): void;
  onOpenDataset(id: string, options?: { tab: 'graph'; graph: { graph: DatasetGraph; from: string } }): void;
}) {
  const openWindow = useAppStore(store => store.openWindow);
  const tables = useMemo(() => template.tables.map(declared => templateTable(template, declared.slot)!), [template]);
  const [parts, setParts] = useState<Record<string, Part>>(() => Object.fromEntries(tables.map(table => [table.slot, { on: table.required, choice: null, draft: { kind: 'none' }, busy: '', error: '', url: '', everyMinutes: 1440, company: '' } satisfies Part])));
  const [datasets, setDatasets] = useState<DatasetSummary[] | null>(null), [unread, setUnread] = useState(false);
  const [writeReport, setWriteReport] = useState(true);
  const [alertsOn, setAlertsOn] = useState<Record<number, boolean>>(() => Object.fromEntries(template.alerts.map((_, index) => [index, true])));
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const owners = useRef(new Map<string, AbortController>());
  useEffect(() => () => { for (const owner of owners.current.values()) owner.abort(); }, []);
  useEffect(() => {
    const owner = new AbortController();
    datasetClient.list(owner.signal).then(value => { if (!owner.signal.aborted) setDatasets(value.datasets.filter(item => item.status !== 'withdrawn' && item.acceptedRevision > 0)); }).catch(() => { if (!owner.signal.aborted) setUnread(true); });
    return () => owner.abort();
  }, []);

  const patch = (slot: string, next: Partial<Part>) => setParts(current => ({ ...current, [slot]: { ...current[slot], ...next } }));
  const matches = useMemo(() => Object.fromEntries(tables.map(table => {
    const part = parts[table.slot];
    return [table.slot, part.draft.kind === 'none' ? null : matchTemplateTable(table, columnsOf(part.draft), part.draft.chosen)];
  })) as Record<string, TableMatch | null>, [tables, parts]);

  /** One request per table at a time: a newer choice for the same table cancels the older one. */
  const work = async (slot: string, label: string, task: (signal: AbortSignal) => Promise<Draft>) => {
    owners.current.get(slot)?.abort();
    const owner = new AbortController();
    owners.current.set(slot, owner);
    patch(slot, { busy: label, error: '' });
    try { const draft = await task(owner.signal); if (!owner.signal.aborted) patch(slot, { draft, busy: '' }); }
    catch (reason) { if (!owner.signal.aborted) patch(slot, { busy: '', error: reason instanceof Error ? reason.message : 'That did not work.' }); }
  };
  const fromFile = (table: TemplateTable, label: string, stage: (signal: AbortSignal) => Promise<StagedOriginal>, source: DatasetSource) => work(table.slot, label, async signal => {
    const staged = await stage(signal);
    const preview = await datasetClient.preview(staged.sha256, undefined, undefined, signal);
    return { kind: 'file', staged, source, preview, chosen: {}, name: table.title.slice(0, DATASET_LIMITS.nameChars), sensitivity: 'normal' };
  });
  const upload = (table: TemplateTable, file: File) => fromFile(table, 'Reading the file', signal => datasetClient.stageFile(file, signal), { kind: 'upload' });
  const watch = (table: TemplateTable, file: File) => {
    const path = desktopFiles()?.pathForFile(file) || '';
    if (!path) { patch(table.slot, { error: 'This window cannot watch a file. Upload it instead, or use the desktop app.' }); return; }
    void fromFile(table, 'Reading the file', signal => datasetClient.stagePath(path, signal), { kind: 'file', path });
  };
  const readUrl = (table: TemplateTable) => {
    const part = parts[table.slot], address = part.url.trim();
    if (!/^https?:\/\/\S+$/i.test(address)) { patch(table.slot, { error: 'Enter a web address that starts with https:// or http://.' }); return; }
    void fromFile(table, 'Downloading the file', signal => datasetClient.stageUrl(address, signal), { kind: 'url', url: address, everyMinutes: part.everyMinutes });
  };
  /** SEC company facts by ticker or CIK (F-407 B3): staged through the filings owner, then read like any file. The
   * dataset checks the filings twice a day; a new filing is a new version. */
  const readFilings = (table: TemplateTable) => {
    const company = parts[table.slot].company.trim();
    if (!company) { patch(table.slot, { error: 'Write a ticker, such as ACME, or a CIK.' }); return; }
    void work(table.slot, 'Reading SEC filings', async signal => {
      const staged = await datasetClient.stageFilings(company, signal);
      const preview = await datasetClient.preview(staged.original.sha256, undefined, undefined, signal);
      return { kind: 'file', staged: staged.original, source: { kind: 'filings', cik: staged.filer.cik, name: staged.filer.name.slice(0, 200), everyMinutes: 720 }, preview, chosen: {},
        name: `${table.title} · ${staged.filer.name}`.slice(0, DATASET_LIMITS.nameChars), sensitivity: 'normal' };
    });
  };
  const useExisting = (table: TemplateTable, id: string) => id && work(table.slot, 'Reading the dataset', async signal => ({ kind: 'existing', dataset: (await datasetClient.detail(id, signal)).dataset, chosen: {} }));
  const choose = (slot: string, columnSlot: string, columnId: string) => {
    const draft = parts[slot].draft;
    if (draft.kind === 'none') return;
    const match = matches[slot];
    // Keep every current suggestion as a choice, so changing one column does not move the others.
    patch(slot, { draft: { ...draft, chosen: { ...(match?.mapping ?? {}), ...draft.chosen, [columnSlot]: columnId || null } } });
  };

  const active = tables.filter(table => parts[table.slot].on);
  const allReady = active.length > 0 && active.every(table => ready(parts[table.slot], matches[table.slot]));
  const busyTables = active.some(table => parts[table.slot].busy);
  const plannedSetups = useMemo(() => {
    const out: Record<string, TemplateTableSetup> = {};
    for (const table of active) {
      const part = parts[table.slot], match = matches[table.slot];
      if (!match || part.draft.kind === 'none' || !tableMatchReady(match)) continue;
      const columns = columnsOf(part.draft);
      out[table.slot] = { datasetId: '', name: part.draft.kind === 'file' ? part.draft.name : part.draft.dataset.name, mapping: match.mapping,
        columnNames: Object.fromEntries(table.columns.flatMap(column => { const id = match.mapping[column.slot]; return id ? [[column.slot, part.draft.kind === 'file' ? column.name : columns.find(item => item.id === id)?.name ?? column.name]] : []; })) };
    }
    return out;
  }, [active, parts, matches]);
  const anyMatched = Object.keys(plannedSetups).length > 0;
  const sections = useMemo(() => {
    const report = templateReport(template, plannedSetups, '');
    const included = new Set(report.markdown.split('\n').filter(line => line.startsWith('## ')).map(line => line.slice(3)));
    // Alternative sections (one for files with period lengths, one for files without) share a heading: list it once.
    return [...new Set(template.report.sections.map(section => section.heading))].map(heading => ({ heading, included: included.has(heading) }));
  }, [template, plannedSetups]);
  const offered = useMemo(() => template.alerts.map((alert, index) => {
    const table = tables.find(item => item.slot === alert.table);
    const setup = plannedSetups[alert.table];
    const missing = setup ? templateAlertSlots(alert).find(slot => !setup.mapping[slot]) : undefined;
    const available = Boolean(setup && !missing);
    const part = parts[alert.table];
    const column = missing ? table?.columns.find(item => item.slot === missing)?.name ?? 'matching' : null;
    const why = available ? '' : !part?.on ? `Needs the ${table?.title ?? alert.table} table.` : part.draft.kind === 'none' ? `Choose a file or a dataset for ${table?.title ?? 'its table'} first.`
      : !setup ? 'Match the needed columns first.' : `Needs a ${column} column.`;
    return { alert, index, table, available, why };
  }), [template, tables, plannedSetups, parts]);

  const setUp = async () => {
    setBusy('Setting up'); setError('');
    const setups: Record<string, SetUp> = { ...(done?.setups ?? {}) };
    let failed: Done['failed'] = null;
    const plans = placesPlans(template, tables, parts, matches);
    // A places table is made before the tables that take their points from it.
    const lists = new Set(Object.values(plans).map(plan => plan.from));
    const order = [...active.filter(table => lists.has(table.slot)), ...active.filter(table => !lists.has(table.slot))];
    for (const table of order) {
      if (setups[table.slot]) continue;
      const part = parts[table.slot], match = matches[table.slot]!;
      try {
        if (part.draft.kind === 'existing') {
          const dataset = part.draft.dataset;
          setups[table.slot] = { datasetId: dataset.id, name: dataset.name, mapping: match.mapping, created: false, placed: Boolean(dataset.places), ...(dataset.places ? { placesFrom: dataset.places.from } : {}),
            columnNames: Object.fromEntries(Object.entries(match.mapping).flatMap(([slot, id]) => { const column = id && dataset.columns.find(item => item.id === id); return column ? [[slot, column.name]] : []; })) };
          continue;
        }
        if (part.draft.kind !== 'file') continue;
        setBusy(`Creating “${part.draft.name.trim()}”`);
        const plan = plans[table.slot], list = plan && !plan.refused ? setups[plan.from] : undefined;
        const places = plan && list ? { from: list.datasetId, column: match.mapping[plan.column]!, key: list.mapping[plan.key]! } : undefined;
        const input = templateCreateInput(template, table, { original: part.draft.staged.sha256, read: part.draft.preview.read, columns: part.draft.preview.columns }, match,
          { name: part.draft.name.trim(), sensitivity: part.draft.sensitivity, source: part.draft.source, ...(places ? { places } : {}) });
        const outcome = await datasetClient.create(input);
        if (!outcome.dataset) throw new Error('The dataset was not created.');
        setups[table.slot] = { datasetId: outcome.dataset.id, name: outcome.dataset.name, mapping: match.mapping, created: true, placed: Boolean(places), ...(places ? { placesFrom: places.from } : {}), ...(plan?.refused ? { placesRefused: plan.refused } : {}),
          columnNames: Object.fromEntries(Object.entries(match.mapping).flatMap(([slot, id]) => { const column = id && input.columns.find(item => item.id === id); return column ? [[slot, column.name]] : []; })) };
      } catch (reason) { failed = { slot: table.slot, error: reason instanceof Error ? reason.message : 'The dataset could not be created.' }; break; }
    }
    const result: Done = { setups, failed, report: done?.report ?? null, reportError: '', alerts: done?.alerts ?? 0, alertError: '' };
    if (!failed) {
      if (writeReport && !result.report) {
        setBusy('Writing the report');
        try {
          const { createReadyReport } = await import('../../../report-studio/runtime/reportCreate');
          const made = templateReport(template, setups, new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }));
          const report = createReadyReport({ title: made.title, markdown: made.markdown, question: `Set up from the ${template.title} template in Analytics.` });
          result.report = { id: report.id, title: report.title };
          openWindow('report-studio', 'Report Studio', { reportId: report.id }, { width: 1240, height: 780 });
        } catch (reason) { result.reportError = reason instanceof Error ? reason.message : 'The report could not be saved.'; }
      }
      const rules = templateAlertRules(template, setups, index => Boolean(alertsOn[index]));
      if (rules.length && !result.alerts) {
        setBusy('Adding the alerts');
        try {
          const { alertsApi } = await import('../../../alerts/runtime/alertsClient');
          for (const rule of rules) { await alertsApi.createDatasetRule(rule); result.alerts += 1; }
        } catch (reason) { result.alertError = `${result.alerts ? `${plural(result.alerts, 'alert')} added; the rest` : 'The alerts'} could not be added: ${reason instanceof Error ? reason.message : 'Alerts did not answer.'}`; }
      }
    }
    setDone(result); setBusy('');
  };

  if (done && !done.failed) return <TemplateDone template={template} tables={tables} done={done} onBack={onBack} onOpenDataset={onOpenDataset}
    onOpenReport={id => openWindow('report-studio', 'Report Studio', { reportId: id }, { width: 1240, height: 780 })}
    onOpenAlerts={() => openWindow('alerts', 'Alerts', { alertsRequest: { view: 'rules', sequence: Date.now() } })}
    onOpenMap={(id, name) => openWindow('world-map', 'World Map', { table: { liveDatasetId: id, name } }, { width: 1400, height: 850 })} />;

  const fileCount = active.filter(table => parts[table.slot].draft.kind === 'file').length;
  const actionText = busy ? 'Setting up…' : `Set up${fileCount ? ` ${plural(fileCount, 'dataset')}` : ''}${writeReport ? `${fileCount ? ' and' : ''} the report` : ''}`;
  return <section className="live-data-setup" aria-label={`Set up ${template.title}`}>
    <header className="live-data-subhead"><button type="button" className="analytics-text-button" onClick={onBack}><ArrowLeft size={15} />All templates</button></header>
    <div className="live-data-setup-intro"><h2>{template.title}</h2><p>{template.summary}</p></div>
    <div className="live-data-setup-body">
      <div className="live-data-template-parts">
        {tables.map(table => <TablePart key={table.slot} template={template} table={table} part={parts[table.slot]} match={matches[table.slot]} datasets={datasets} unread={unread} locked={Boolean(busy) || Boolean(done?.setups[table.slot])}
          onToggle={on => patch(table.slot, { on })} onPick={choice => patch(table.slot, { choice, error: '' })} onUpload={file => void upload(table, file)} onWatch={file => watch(table, file)}
          onUrl={(url, everyMinutes) => patch(table.slot, { url, everyMinutes })} onReadUrl={() => readUrl(table)} onCompany={company => patch(table.slot, { company, error: '' })} onReadFilings={() => readFilings(table)} onExisting={id => void useExisting(table, id)} onChoose={(slot, id) => choose(table.slot, slot, id)}
          onClear={() => { owners.current.get(table.slot)?.abort(); patch(table.slot, { draft: { kind: 'none' }, busy: '', error: '' }); }}
          onDraft={next => { const draft = parts[table.slot].draft; if (draft.kind === 'file') patch(table.slot, { draft: { ...draft, ...next } }); }} />)}
      </div>
      <aside className="live-data-setup-form is-summary" aria-label="What it sets up">
        <section aria-labelledby="template-report-title">
          <h3 id="template-report-title">Report</h3>
          <label className="live-data-check"><input type="checkbox" checked={writeReport} onChange={event => setWriteReport(event.target.checked)} /><span>Write the “{template.report.title}” in Report Studio. Its tables and charts read the datasets and change with each new version.</span></label>
          {writeReport && <ul className="live-data-template-sections">{sections.map(section => {
            const leftOut = anyMatched && !section.included;
            return <li key={section.heading} className={leftOut ? 'is-left-out' : ''}>{section.heading}{leftOut ? ' · left out: its columns or table are not set up' : ''}</li>;
          })}</ul>}
          {writeReport && !anyMatched && <p className="live-data-hint">Each section is written when the columns it reads are matched.</p>}
        </section>
        {offered.length > 0 && <section aria-labelledby="template-alerts-title">
          <h3 id="template-alerts-title">Alerts</h3>
          {offered.map(item => <label key={item.index} className="live-data-check"><input type="checkbox" checked={item.available && Boolean(alertsOn[item.index])} disabled={!item.available} onChange={event => setAlertsOn(current => ({ ...current, [item.index]: event.target.checked }))} />
            <span>{alertText(item.alert, item.table)}{item.available ? '' : <small className="live-data-template-why">{item.why}</small>}</span></label>)}
          <p className="live-data-hint">Alerts open in the app. Add email, a webhook or an agent to a rule in Alerts.</p>
        </section>}
        <MapUses template={template} tables={tables} parts={parts} matches={matches} />
        {error && <p className="live-data-error" role="alert">{error}</p>}
        {done?.failed && <p className="live-data-error" role="alert">{Object.values(done.setups).filter(item => item.created).map(item => `“${item.name}” was created. `).join('')}{tables.find(table => table.slot === done.failed!.slot)?.title} could not be: {done.failed.error} Nothing else was set up yet; change the file or its columns, then set up the rest.</p>}
      </aside>
    </div>
    {/* One bar for the whole page, kept in view at the bottom: Set up is reachable from any table. */}
    <div className="live-data-template-bar">
      <p className="live-data-hint">{busy ? `${busy}…` : allReady ? 'Nothing is saved until you set it up.' : active.some(table => parts[table.slot].draft.kind === 'none') ? 'Choose a file or a dataset for each table you use.' : 'Every needed column must have a match.'}</p>
      <button type="button" className="analytics-secondary" onClick={onBack} disabled={Boolean(busy)}>Cancel</button>
      <button type="button" className="analytics-primary" disabled={Boolean(busy) || busyTables || !allReady} onClick={() => void setUp()}>{actionText}</button>
    </div>
  </section>;
}

/** ", with Port code from Port locations" when a suggested node column comes from the places table, else "". */
function graphFromList(graph: DatasetGraph, table: TemplateTable, list: TemplateTable | undefined) {
  if (!list || !graph.nodes.some(node => isPlacesRef(node.column))) return '';
  const names = (table.graph?.nodes ?? []).map(node => table.columns.find(column => column.slot === node.column)?.name ?? node.column);
  return `, with ${names.join(' and ')} from ${list.title}`;
}

function MapUses({ template, tables, parts, matches }: { template: DatasetTemplate; tables: TemplateTable[]; parts: Record<string, Part>; matches: Record<string, TableMatch | null> }) {
  const plans = placesPlans(template, tables, parts, matches);
  const rows = tables.filter(table => parts[table.slot].on && (template.graph.includes(table.slot) || template.map.includes(table.slot))).flatMap(table => {
    const match = matches[table.slot];
    if (!match || !tableMatchReady(match)) return [];
    const plan = plans[table.slot];
    const existing = parts[table.slot].draft.kind === 'existing' ? (parts[table.slot].draft as Extract<Draft, { kind: 'existing' }>).dataset : null;
    // The template's places table can give a node column only when it is the list the rows are looked up in.
    const listSlot = template.places?.find(item => item.table === table.slot)?.from;
    const listDraft = listSlot ? parts[listSlot]?.draft : undefined;
    const sameList = plan ? !plan.refused : Boolean(existing?.places && listDraft?.kind === 'existing' && listDraft.dataset.id === existing.places.from);
    const listMapping = sameList && listSlot ? matches[listSlot]?.mapping : undefined;
    const uses = templateUses(template, table, match.mapping, Boolean((plan && !plan.refused) || existing?.places), listMapping);
    // The row label already names the map, so the need starts at the verb.
    const short = (text: string | null) => (text ?? '').replace(/^(Neural|World) Map needs/, 'Needs');
    const listTitle = plan ? tables.find(item => item.slot === plan.from)?.title : undefined;
    const codeName = plan ? table.columns.find(column => column.slot === plan.column)?.name : undefined;
    const mapText = plan?.refused ? plan.refused
      : uses.map ? plan ? `${table.title}: each row takes its point from ${listTitle} by ${codeName}; a code it does not have stays off the map.`
        : existing?.places ? `${table.title}: each row takes its point from the places list chosen in its Columns.` : `${table.title}: each row has a latitude and a longitude, so it can open as a layer.`
      : short(uses.mapNeeds);
    return [
      ...(template.graph.includes(table.slot) ? [{ key: `${table.slot}-graph`, label: 'Neural Map', text: uses.graph ? `${table.title}: suggested as nodes${graphFromList(uses.graph, table, listSlot ? tables.find(item => item.slot === listSlot) : undefined)}. You preview it in the dataset before anything is added.` : short(uses.graphNeeds) }] : []),
      ...(template.map.includes(table.slot) ? [{ key: `${table.slot}-map`, label: 'World Map', text: mapText }] : []),
    ];
  });
  if (!rows.length) return null;
  return <section aria-labelledby="template-maps-title">
    <h3 id="template-maps-title">Maps</h3>
    <dl className="live-data-template-uses">{rows.map(row => <div key={row.key}><dt>{row.label}</dt><dd>{row.text}</dd></div>)}</dl>
  </section>;
}

function TablePart({ template, table, part, match, datasets, unread, locked, onToggle, onPick, onUpload, onWatch, onUrl, onReadUrl, onCompany, onReadFilings, onExisting, onChoose, onClear, onDraft }: {
  template: DatasetTemplate; table: TemplateTable; part: Part; match: TableMatch | null; datasets: DatasetSummary[] | null; unread: boolean; locked: boolean;
  onToggle(on: boolean): void; onPick(choice: Choice): void; onUpload(file: File): void; onWatch(file: File): void; onUrl(url: string, everyMinutes: number): void; onReadUrl(): void;
  onCompany(company: string): void; onReadFilings(): void;
  onExisting(id: string): void; onChoose(slot: string, id: string): void; onClear(): void; onDraft(next: { name?: string; sensitivity?: Sensitivity }): void;
}) {
  const fileInput = useRef<HTMLInputElement>(null), watchInput = useRef<HTMLInputElement>(null);
  const canWatch = Boolean(desktopFiles());
  // A table borrowed from another template (the brief's port calls) prefers datasets made from that template.
  const sameAs = template.tables.find(item => item.slot === table.slot)?.sameAs;
  const origin = (sameAs && datasetTemplate(sameAs.template)) || template;
  const key = templateKey(origin);
  const madeFrom = origin === template ? ' · made from this template' : ` · made from the ${origin.title} template`;
  const choices = useMemo(() => [...(datasets ?? [])].sort((a, b) => Number(b.template === key) - Number(a.template === key) || a.name.localeCompare(b.name)), [datasets, key]);
  const headingId = `template-table-${table.slot}`;
  if (!part.on) return <article className="live-data-template-part is-off" aria-labelledby={headingId}>
    <div className="live-data-template-part-head"><div><h3 id={headingId}>{table.title} <span className="live-data-status is-off">Optional</span></h3><p>{table.purpose}</p></div>
      <button type="button" className="analytics-secondary" onClick={() => onToggle(true)}>Add this table</button></div>
  </article>;
  return <article className="live-data-template-part" aria-labelledby={headingId}>
    <div className="live-data-template-part-head">
      <div><h3 id={headingId}>{table.title} <span className={`live-data-status ${table.required ? 'is-wait' : 'is-off'}`}>{table.required ? 'Needed' : 'Optional'}</span></h3><p>{table.purpose}</p></div>
      {!table.required && !locked && <button type="button" className="analytics-text-button" onClick={() => { onClear(); onToggle(false); }}>Leave out</button>}
    </div>
    {part.draft.kind === 'none' ? <>
      <div className="live-data-template-choices" role="group" aria-label={`Where ${table.title} comes from`}>
        <button type="button" className="live-data-template-choice" disabled={Boolean(part.busy)} onClick={() => { onPick('upload'); fileInput.current?.click(); }}><Upload size={16} aria-hidden="true" /><span><strong>Upload a file</strong><small>CSV, TSV, JSON or Excel</small></span></button>
        <button type="button" className="live-data-template-choice" disabled={Boolean(part.busy) || !canWatch} onClick={() => { onPick('file'); watchInput.current?.click(); }}><HardDrive size={16} aria-hidden="true" /><span><strong>Watch a file</strong><small>{canWatch ? 'Read again each time it is saved' : 'In the desktop app'}</small></span></button>
        {table.feeds === 'sec-company-facts' && <button type="button" className="live-data-template-choice" aria-pressed={part.choice === 'filings'} disabled={Boolean(part.busy)} onClick={() => onPick('filings')}><Landmark size={16} aria-hidden="true" /><span><strong>Read SEC filings</strong><small>A US filer’s facts, checked twice a day</small></span></button>}
        <button type="button" className="live-data-template-choice" aria-pressed={part.choice === 'url'} disabled={Boolean(part.busy)} onClick={() => onPick('url')}><Globe size={16} aria-hidden="true" /><span><strong>Read a web address</strong><small>Checked on a schedule</small></span></button>
        <button type="button" className="live-data-template-choice" aria-pressed={part.choice === 'existing'} disabled={Boolean(part.busy) || !choices.length} onClick={() => onPick('existing')}><Table2 size={16} aria-hidden="true" /><span><strong>A dataset you have</strong><small>{unread ? 'They could not be read now' : datasets === null ? 'Reading your live data…' : choices.length ? plural(choices.length, 'dataset') : 'None yet'}</small></span></button>
      </div>
      <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onUpload(file); }} />
      <input ref={watchInput} type="file" accept={ACCEPT} hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onWatch(file); }} />
      {part.choice === 'url' && <form className="live-data-template-inline" onSubmit={event => { event.preventDefault(); onReadUrl(); }}>
        <label className="live-data-field"><span>Address</span><input type="url" value={part.url} placeholder="https://example.org/data.csv" onChange={event => onUrl(event.target.value, part.everyMinutes)} /></label>
        <label className="live-data-field"><span>Check</span><select aria-label="Check" value={part.everyMinutes} onChange={event => onUrl(part.url, Number(event.target.value))}>{INTERVALS.map(item => <option key={item.minutes} value={item.minutes}>{item.label}</option>)}</select></label>
        <button type="submit" className="analytics-primary" disabled={Boolean(part.busy) || !part.url.trim()}>Read it</button>
      </form>}
      {part.choice === 'filings' && <form className="live-data-template-inline" onSubmit={event => { event.preventDefault(); onReadFilings(); }}>
        <label className="live-data-field"><span>Ticker or CIK</span><input value={part.company} maxLength={20} placeholder="ACME or 0000000001" autoCapitalize="characters" spellCheck={false} onChange={event => onCompany(event.target.value)} /></label>
        <button type="submit" className="analytics-primary" disabled={Boolean(part.busy) || !part.company.trim()}>Read filings</button>
        <p className="live-data-hint">From SEC EDGAR company facts (public). A ticker is checked against the company’s own SEC record. Each figure keeps its filing; a new filing becomes a new version.</p>
      </form>}
      {part.choice === 'existing' && <label className="live-data-field live-data-template-inline"><span>Dataset</span>
        <select aria-label={`Dataset for ${table.title}`} value="" onChange={event => onExisting(event.target.value)}>
          <option value="">Choose a dataset</option>
          {choices.map(item => <option key={item.id} value={item.id}>{item.name}{item.template === key ? madeFrom : ''}</option>)}
        </select></label>}
    </> : <Mapping table={table} draft={part.draft} match={match} locked={locked} onChoose={onChoose} onClear={onClear} onDraft={onDraft} />}
    {/* Progress and a refusal stay next to the choice or form they answer, above the blank-workbook link. */}
    {part.busy && <p className="live-data-progress" role="status">{part.busy}…</p>}
    {part.error && <p className="live-data-error" role="alert">{part.error}</p>}
    {part.draft.kind === 'none' && <button type="button" className="live-data-link" onClick={event => saveBytes(event, templateWorkbookName(template, table), templateWorkbook(template, table), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}>
      <Download size={13} aria-hidden="true" />No file yet? Download a blank workbook with these columns</button>}
  </article>;
}

function Mapping({ table, draft, match, locked, onChoose, onClear, onDraft }: {
  table: TemplateTable; draft: Exclude<Draft, { kind: 'none' }>; match: TableMatch | null; locked: boolean;
  onChoose(slot: string, id: string): void; onClear(): void; onDraft(next: { name?: string; sensitivity?: Sensitivity }): void;
}) {
  const [more, setMore] = useState(false);
  const columns = columnsOf(draft);
  const sample = (id: string) => {
    if (draft.kind !== 'file') return '';
    const at = draft.preview.columns.findIndex(column => column.id === id);
    const value = draft.preview.sample.find(row => row[at] !== null && row[at] !== undefined && row[at] !== '')?.[at];
    return value === undefined || value === null ? '' : String(value);
  };
  if (!match) return null;
  // A row the operator changed stays in view, even when it now has no match.
  const shown = table.columns.filter(column => more || column.required || match.mapping[column.slot] || column.slot in draft.chosen || (table.oneOf ?? []).some(group => group.includes(column.slot)));
  const hidden = table.columns.length - shown.length;
  const name = (id: string) => columns.find(column => column.id === id)?.name ?? '';
  // The key in the template's words (Port ID + Date), whatever the file calls those columns.
  const slotName = (id: string) => table.columns.find(column => match.mapping[column.slot] === id)?.name ?? name(id);
  const keyText = match.key ? match.key.map(slotName).join(' + ') : null;
  const unused = match.unused.map(name).filter(Boolean);
  return <div className="live-data-template-mapping">
    <p className="live-data-subhead-facts"><FileSpreadsheet size={15} aria-hidden="true" />
      {draft.kind === 'file' ? `${draft.preview.name} · ${plural(draft.preview.totalRows, 'row')} · ${plural(draft.preview.headers.length, 'column')}` : `${draft.dataset.name} · version ${draft.dataset.acceptedRevision}`}
      {!locked && <button type="button" className="live-data-link" onClick={onClear}>{draft.kind === 'file' ? 'Choose another file' : 'Choose another source'}</button>}</p>
    <table className="live-data-template-columns">
      <caption className="live-data-visually-hidden">Which column of {draft.kind === 'file' ? 'the file' : 'the dataset'} plays each part of {table.title}</caption>
      <thead><tr><th scope="col">Template column</th><th scope="col">{draft.kind === 'file' ? 'Column in your file' : 'Column in the dataset'}</th><th scope="col"><span className="live-data-visually-hidden">Match</span></th></tr></thead>
      <tbody>{shown.map(column => {
        const id = match.mapping[column.slot];
        const problem = match.problems[column.slot];
        const group = match.missingOneOf.find(slots => slots.includes(column.slot));
        const needed = match.missing.includes(column.slot) || Boolean(group);
        const others = group?.filter(slot => slot !== column.slot).map(slot => table.columns.find(item => item.slot === slot)?.name ?? slot) ?? [];
        const value = id ? sample(id) : '';
        return <tr key={column.slot}>
          <th scope="row"><strong>{column.name}{column.unit ? <small> ({column.unit})</small> : null}</strong><small>{column.meaning}</small></th>
          <td><select aria-label={`Column for ${column.name}`} value={id ?? ''} disabled={locked} onChange={event => onChoose(column.slot, event.target.value)}>
            <option value="">{draft.kind === 'file' ? 'Not in this file' : 'Not in this dataset'}</option>
            {columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>{value && <small className="live-data-template-sample">First value: {value}</small>}</td>
          <td>{problem ? <span className="live-data-status is-warn">{problem}</span> : id ? <span className="live-data-status is-ok">Matched</span> : needed ? <span className="live-data-status is-warn">{others.length ? `Needed, or ${others.join(' or ')}` : 'Needed'}</span> : <span className="live-data-status is-off">No match</span>}</td>
        </tr>;
      })}</tbody>
    </table>
    {hidden > 0 && <button type="button" className="live-data-link" onClick={() => setMore(true)}>Show {plural(hidden, 'more column')} this template can use</button>}
    <p className={`live-data-key-quality${keyText ? '' : ' is-warning'}`}>{keyText ? `Each row is identified by ${keyText}.` : 'No row identity yet: match the columns marked Needed.'}</p>
    {unused.length > 0 && <p className="live-data-hint">Also kept as they are: {unused.join(', ')}.</p>}
    {draft.kind === 'file' && <div className="live-data-field-row">
      <label className="live-data-field"><span>Dataset name</span><input value={draft.name} maxLength={DATASET_LIMITS.nameChars} disabled={locked} onChange={event => onDraft({ name: event.target.value })} /></label>
      <label className="live-data-field"><span>Who may read it</span><select aria-label="Who may read it" value={draft.sensitivity} disabled={locked} onChange={event => onDraft({ sensitivity: event.target.value as Sensitivity })}>
        <option value="normal">Me, and research models when Analytics allows them</option>
        <option value="private">Me only; models do not read it</option>
        <option value="local_only">Me only, on this computer; never sent anywhere</option>
      </select></label>
    </div>}
    {draft.kind === 'existing' && <p className="live-data-hint">The dataset is used as it is: its columns, checks and versions do not change.</p>}
  </div>;
}

function TemplateDone({ template, tables, done, onBack, onOpenDataset, onOpenReport, onOpenAlerts, onOpenMap }: {
  template: DatasetTemplate; tables: TemplateTable[]; done: Done; onBack(): void;
  onOpenDataset(id: string, options?: { tab: 'graph'; graph: { graph: DatasetGraph; from: string } }): void;
  onOpenReport(id: string): void; onOpenAlerts(): void; onOpenMap(id: string, name: string): void;
}) {
  const entries = tables.flatMap(table => {
    const setup = done.setups[table.slot];
    if (!setup) return [];
    const listSlot = template.places?.find(item => item.table === table.slot)?.from;
    const list = listSlot ? done.setups[listSlot] : undefined;
    const listMapping = list && setup.placesFrom === list.datasetId ? list.mapping : undefined;
    return [{ table, setup, uses: templateUses(template, table, setup.mapping, setup.placed, listMapping) }];
  });
  return <section className="live-data-setup" aria-label={`${template.title} is set up`}>
    <header className="live-data-subhead"><button type="button" className="analytics-text-button" onClick={onBack}><ArrowLeft size={15} />All templates</button></header>
    <div className="live-data-setup-intro"><h2>{template.title} is set up</h2><p>Each dataset keeps its versions and checks in Live data. New versions update the report, the alerts and the maps that use them.</p></div>
    <ul className="live-data-template-done">
      {entries.map(({ table, setup, uses }) => <li key={table.slot}>
        <div>
          <strong>{setup.created ? `Dataset “${setup.name}” created` : `Uses “${setup.name}”`}</strong>
          <small>{setup.name === table.title ? '' : `For the ${table.title} table. `}{setup.created ? 'Its first rows are being saved; Live data shows when they are in.' : 'Used as it is: its columns, checks and versions do not change.'}</small>
          {[uses.graphNeeds, setup.placesRefused ?? uses.mapNeeds].filter(Boolean).map(text => <small key={text} className="live-data-template-why">{text}</small>)}
        </div>
        <div className="live-data-template-done-actions">
          <button type="button" className="analytics-secondary" onClick={() => onOpenDataset(setup.datasetId)}>Open dataset<ArrowUpRight size={14} aria-hidden="true" /></button>
          {uses.graph && <button type="button" className="analytics-secondary" onClick={() => onOpenDataset(setup.datasetId, { tab: 'graph', graph: { graph: uses.graph!, from: template.title } })}>Preview on Neural Map</button>}
          {uses.map && <button type="button" className="analytics-secondary" onClick={() => onOpenMap(setup.datasetId, setup.name)}>Open on World Map</button>}
        </div>
      </li>)}
      {(done.report || done.reportError) && <li>
        <div><strong>{done.report ? `Report “${done.report.title}” saved` : 'The report was not saved'}</strong><small>{done.report ? 'Opened in Report Studio. Its tables and charts read the datasets above.' : done.reportError}</small></div>
        {done.report && <div className="live-data-template-done-actions"><button type="button" className="analytics-secondary" onClick={() => onOpenReport(done.report!.id)}>Open report<ArrowUpRight size={14} aria-hidden="true" /></button></div>}
      </li>}
      {(done.alerts > 0 || done.alertError) && <li>
        <div><strong>{done.alerts ? `${plural(done.alerts, 'alert')} added` : 'Alerts were not added'}</strong><small>{done.alertError || 'They show in Alerts; add a channel there to be told elsewhere.'}</small></div>
        {done.alerts > 0 && <div className="live-data-template-done-actions"><button type="button" className="analytics-secondary" onClick={onOpenAlerts}>Open Alerts<ArrowUpRight size={14} aria-hidden="true" /></button></div>}
      </li>}
    </ul>
  </section>;
}
