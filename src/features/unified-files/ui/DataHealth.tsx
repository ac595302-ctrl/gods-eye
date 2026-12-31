import ReadProblem from '../../../shared/ui/ReadProblem';
import WaitButton from '../../../shared/ui/WaitButton';
import {noJson} from '../../../shared/noJson';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import './dataHealth.css';
import React, {useEffect, useRef, useState} from 'react';
import type {CoverageGapPage, RecordTypeDescriptor, TypeCoverage} from '../../../shared/recordTypeContract';
import {memoryRecordLabel} from '../../../shared/memoryRecordLabel';

interface HealthCheck {id: string; title: string; severity: 'defect' | 'warning'; count: number; examples: Array<{id: string; label: string; detail?: string}>; fix: string}
interface HealthReport {checkedAt: string; liveObjects: number; liveSources: number; checks: HealthCheck[]; addedSince?: boolean}
const NEED = {required: 'Required', expected: 'Expected', optional: 'Optional'} as const;
/** An example's detail ends in a stored type code ("3× sec_filing"); people read the type's name. */
const typeWords = (detail: string) => detail.replace(/[a-z][a-z_-]*$/, code => code === 'untyped' ? 'no type' : memoryRecordLabel({kind: code, subtype: code}));
const read = <T,>(url: string, signal: AbortSignal) => fetch(url, {credentials: 'same-origin', cache: 'no-store', signal})
  .then(async response => { const value = await response.json().catch(noJson); if (!response.ok) throw Error(value.error || 'Unified Memory could not be read.'); return value as T; });

/** The time of a count, with its day when that is not today. */
const countedWords = (at: string) => { const date = new Date(at), time = date.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'}); return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}, ${time}`; };

/** The records of one type that lack one requirement, a page at a time; each opens that exact record. */
function GapList({type, requirement, onSelect, autoFocus}: {type: string; requirement: string; onSelect: (id: string) => void; autoFocus?: boolean}) {
  const [page, setPage] = useState<CoverageGapPage | null>(null), [offset, setOffset] = useState(0), [error, setError] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const owner = new AbortController();
    void read<CoverageGapPage>(`/api/world-memory/record-types/${encodeURIComponent(type)}/gaps/${encodeURIComponent(requirement)}?offset=${offset}`, owner.signal)
      .then(value => { if (!owner.signal.aborted) setPage(value); }).catch(reason => { if (!owner.signal.aborted) setError(reason.message); });
    return () => owner.abort();
  }, [type, requirement, offset]);
  useEffect(() => { if (autoFocus && page) { first.current?.focus({preventScroll: true}); first.current?.scrollIntoView({block: 'nearest'}); } }, [autoFocus, !!page]);
  if (error) return <p role="alert">{error}</p>;
  if (!page) return <LoadingSkeleton label="Reading records" count={5} height={44} />;
  return <div className="unified-library-health-examples" role="group" aria-label={`Records without ${page.label.toLowerCase()}`}>
    {page.records.map((record, index) => <button type="button" ref={index === 0 ? first : undefined} key={record.id} onClick={() => onSelect(record.id)}>{record.label}</button>)}
    {(page.offset > 0 || page.hasMore) && <span className="unified-library-health-pages">
      <button type="button" disabled={!page.offset} onClick={() => setOffset(Math.max(0, offset - 25))}>Previous</button>
      <button type="button" disabled={!page.hasMore} onClick={() => setOffset(offset + 25)}>Next</button></span>}
  </div>;
}

/** The operator's need for one requirement: Required, Expected or Optional. Changing it changes how gaps are judged
 * (Facts, Coverage, Needs attention), never a record; the type's own need stays one click away (Reset). */
function NeedPicker({type, item, onChanged}: {type: string; item: TypeCoverage['requirements'][number]; onChanged: () => void}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async (need: keyof typeof NEED | null) => {
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/world-memory/record-types/${encodeURIComponent(type)}/requirements/${encodeURIComponent(item.key)}`, {method: 'PUT', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({need})});
      if (!response.ok) throw Error((await response.json().catch(noJson)).error || 'The change was not saved.');
      window.dispatchEvent(new Event('world-memory:invalidated')); onChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The change was not saved.'); } finally { setBusy(false); }
  };
  return <span className="unified-library-need">
    <select aria-label={`Need for ${item.label}`} value={item.need} disabled={busy} onChange={event => void save(event.target.value as keyof typeof NEED)}>
      {(Object.keys(NEED) as Array<keyof typeof NEED>).map(need => <option key={need} value={need}>{NEED[need]}{(item.defaultNeed || item.need) === need ? ' (default)' : ''}</option>)}
    </select>
    {item.defaultNeed && <><small>Changed by you</small><button type="button" disabled={busy} onClick={() => void save(null)}>Reset</button></>}
    {error && <small role="alert">{error}</small>}
  </span>;
}

/** Each record type's contract and how many records meet each requirement. A read over canonical records, not a
 * score: a share is met/records, and the records that lack it are one click away. */
function Coverage({onSelect, initial}: {onSelect: (id: string) => void; initial?: {type?: string; key?: string}}) {
  const [data, setData] = useState<{types: RecordTypeDescriptor[]; coverage: TypeCoverage[] | null; countedAt?: string | null; counting?: boolean} | null>(null), [error, setError] = useState(''), [recountError, setRecountError] = useState(''), [poll, setPoll] = useState(0);
  const [open, setOpen] = useState<{type: string; key: string} | null>(initial?.type && initial.key ? {type: initial.type, key: initial.key} : null);
  useEffect(() => {
    const owner = new AbortController();
    void read<{types: RecordTypeDescriptor[]; coverage: TypeCoverage[] | null; countedAt?: string | null; counting?: boolean}>('/api/world-memory/record-types' + (poll ? '' : '?open=1'), owner.signal)
      .then(value => { if (!owner.signal.aborted) setData(value); }).catch(reason => { if (!owner.signal.aborted) setError(reason.message); });
    return () => owner.abort();
  }, [poll]);
  // The counts are made in the background; while the first count runs, ask again (bounded).
  useEffect(() => { if (!data || (data.coverage && !data.counting) || poll >= 40) return; const timer = setTimeout(() => setPoll(value => value + 1), 1500); return () => clearTimeout(timer); }, [data, poll]);
  const recount = async () => {
    setRecountError('');
    try {
      const response = await fetch('/api/world-memory/record-types/recount', {method: 'POST', credentials: 'same-origin'});
      if (!response.ok) throw Error((await response.json().catch(noJson)).error || 'The count did not start. Try again.');
      setData(current => current ? {...current, counting: true} : current); setPoll(1); window.dispatchEvent(new Event('world-memory:invalidated'));
    } catch (reason) { setRecountError(reason instanceof Error ? reason.message : 'The count did not start. Try again.'); }
  };
  // The looks stop after a minute; the count itself goes on, so the person can look again.
  const late = poll >= 40 && data && (!data.coverage || data.counting) && <> <span role="status">It takes longer than usual.</span> <button type="button" onClick={() => setPoll(1)}>Look again</button></>;
  if (error) return <ReadProblem onRetry={() => { setError(''); setPoll(value => value + 1); }}>{error}</ReadProblem>;
  if (!data) return <LoadingSkeleton label="Reading record types" count={6} height={36} />;
  if (!data.coverage) return <div className="unified-library-coverage"><h3>Coverage by record type</h3><p role="status">Counting records by type in the background…{late}</p></div>;
  const coverage = data.coverage;
  return <div className="unified-library-coverage">
    <h3>Coverage by record type</h3>
    <p>Each type of record should have certain facts and links. Changing what is needed changes which gaps are listed; your records are never changed. Counts leave out removed records.</p>
    <p className="unified-library-coverage-counted">{data.counting ? 'Counting again…' : data.countedAt ? `Counted at ${new Date(data.countedAt).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})}` : ''}
      {!data.counting && <WaitButton waiting="Counting…" onPress={recount}>Count again</WaitButton>}{late}{recountError && <span role="alert"> {recountError}</span>}</p>
    {coverage.map(type => {
      const contract = data.types.find(item => item.id === type.type)!;
      const gaps = type.requirements.filter(item => item.missing > 0 && item.need !== 'optional').length;
      return <details key={type.type} open={open?.type === type.type || undefined} data-type={type.type}>
        <summary><strong>{type.label}</strong><span>{type.records.toLocaleString()} {type.records === 1 ? 'record' : type.plural}{gaps ? ` · ${gaps} ${gaps === 1 ? 'gap' : 'gaps'}` : type.records ? ' · complete' : ''}</span></summary>
        <p>{contract.description}{contract.separate ? ' ' + contract.separate : ''}</p>
        <table><thead><tr><th scope="col">{contract.label} has</th><th scope="col">Need</th><th scope="col">Records</th><th scope="col"><span className="sr-only">Records without it</span></th></tr></thead>
          <tbody>{type.requirements.map(item => {
            const spec = contract.requirements.find(requirement => requirement.key === item.key)!;
            const showing = open?.type === type.type && open.key === item.key;
            return <React.Fragment key={item.key}><tr data-need={item.need} data-missing={item.missing > 0}>
              <th scope="row" title={spec.note || undefined}>{item.label}<small>{item.kind === 'link' ? 'link' : spec.unit || 'fact'}</small></th>
              <td><NeedPicker type={type.type} item={item} onChanged={() => setPoll(value => value + 1)}/></td>
              <td>{type.records ? `${item.met.toLocaleString()} of ${type.records.toLocaleString()}` : '—'}</td>
              <td>{item.missing > 0 && <button type="button" aria-expanded={showing} onClick={() => setOpen(showing ? null : {type: type.type, key: item.key})}>{showing ? 'Hide' : `Show the ${item.missing.toLocaleString()}`}</button>}</td>
            </tr>{showing && <tr><td colSpan={4}><GapList type={type.type} requirement={item.key} onSelect={onSelect} autoFocus={initial?.type === type.type && initial?.key === item.key}/></td></tr>}</React.Fragment>;
          })}</tbody></table>
      </details>;
    })}
  </div>;
}

interface StorageUsage {
  local: {databaseBytes: number; walBytes: number; cacheBytes: number; totalBytes: number; reclaimableBytes: number};
  googleDrive: {segments: number; values: number; bytes: number; manifestVersion: number | null; connected: boolean};
  totalBytes: number;
  savedCopies?: {bytes: number; limitBytes: number};
  coldFiles?: {files: number; bytes: number; plainBytes: number};
  settings: {coldTier: 'on' | 'off'; coldPhotos?: 'on' | 'off'; coldFiles?: 'on' | 'off'};
}
type PhotoSteps = {photos: number; bytes?: number; tiers?: {full: number; card: number; thumb: number; preview: number}};
const size = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`;

/** Where Memory's bytes are: this Mac (database, write-ahead log, Drive cache), Google Drive (verified cold-tier
 * segments and their manifest) and the sum. Measured sizes, read once. Its one control is the owner's switch for the
 * Google Drive tier (off by default) and the one for article photos: each saves the setting only; the move itself happens
 * in quiet-moment maintenance, after a verified upload. The article photos' size steps are shown when the keeper runs. */
function StorageSizes() {
  const [usage, setUsage] = useState<StorageUsage | null>(null), [error, setError] = useState('');
  const [saving, setSaving] = useState(false), [switchError, setSwitchError] = useState(''), [photos, setPhotos] = useState<PhotoSteps | null>(null);
  const setSwitch = async (name: 'coldTier' | 'coldPhotos' | 'coldFiles', on: boolean) => {
    setSaving(true); setSwitchError('');
    try {
      const response = await fetch('/api/world-memory/storage/settings', {method: 'PUT', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({[name]: on ? 'on' : 'off'})});
      const value = await response.json().catch(noJson) as {settings?: StorageUsage['settings']; error?: string};
      if (!response.ok || !value.settings) throw Error(value.error || 'The setting was not saved.');
      setUsage(current => current ? {...current, settings: {...current.settings, coldTier: value.settings!.coldTier, coldPhotos: value.settings!.coldPhotos, coldFiles: value.settings!.coldFiles}} : current);
    } catch (reason) { setSwitchError(reason instanceof Error ? reason.message : 'The setting was not saved.'); }
    finally { setSaving(false); }
  };
  useEffect(() => {
    const owner = new AbortController();
    void read<StorageUsage>('/api/world-memory/storage', owner.signal).then(value => { if (!owner.signal.aborted) setUsage(value); }).catch(reason => { if (!owner.signal.aborted) setError(reason.message); });
    void read<PhotoSteps>('/api/news/photos', owner.signal).then(value => { if (!owner.signal.aborted && value?.tiers) setPhotos(value); }).catch(() => undefined);
    return () => owner.abort();
  }, []);
  if (error) return <div className="unified-library-coverage"><h3>Storage</h3><p role="alert">{error}</p></div>;
  if (!usage) return null;
  const {local, googleDrive, savedCopies} = usage, copiesFull = Boolean(savedCopies && savedCopies.bytes > savedCopies.limitBytes * 0.9), driveOn = usage.settings.coldTier === 'on' || usage.settings.coldPhotos === 'on';
  return <div className="unified-library-coverage" aria-label="Memory storage">
    <h3>Storage</h3>
    <p>On this computer {size(local.totalBytes)}: saved records {size(local.databaseBytes)}, recent changes {size(local.walBytes)}{local.cacheBytes ? `, Google Drive cache ${size(local.cacheBytes)}` : ''}.{local.reclaimableBytes ? ` ${size(local.reclaimableBytes)} of that is empty space that new saves will use.` : ''}</p>
    <p>{googleDrive.segments
      ? `In Google Drive ${size(googleDrive.bytes)}: ${googleDrive.values.toLocaleString()} older ${googleDrive.values === 1 ? 'value' : 'values'} in ${googleDrive.segments} checked ${googleDrive.segments === 1 ? 'file' : 'files'}.${driveOn && !googleDrive.connected ? ' Google Drive is not connected: these open again after you reconnect it in External Apps.' : ''}`
      : !driveOn ? 'In Google Drive: nothing. Moving older values to Google Drive is off.'
        : googleDrive.connected ? 'In Google Drive: nothing yet. Older values move there after a verified upload.' : 'In Google Drive: nothing. Moving older values is on, but Google Drive is not connected in External Apps.'}</p>
    {Boolean(usage.coldFiles?.files) && <p>{usage.coldFiles!.files.toLocaleString()} {usage.coldFiles!.files === 1 ? 'file' : 'files'} of chats, pictures and recordings ({size(usage.coldFiles!.plainBytes)}) {usage.coldFiles!.files === 1 ? 'is' : 'are'} in Google Drive as {size(usage.coldFiles!.bytes)}.{googleDrive.connected ? '' : ' Connect Google Drive in External Apps to open them.'}</p>}
    <p>Total {size(usage.totalBytes)}.</p>
    {savedCopies && <p role={copiesFull ? 'alert' : undefined}>Saved versions use {size(savedCopies.bytes)} of {size(savedCopies.limitBytes)}. {copiesFull ? 'There is almost no room for new versions. Delete saved items that you do not need, then empty Trash.' : 'Each version is kept once and compressed.'}</p>}
    {photos?.tiers && <p>Article photos {photos.bytes ? size(photos.bytes) : ''}: {photos.tiers.full.toLocaleString()} full size (opened in the last 2 days), {photos.tiers.card.toLocaleString()} card size, {photos.tiers.thumb.toLocaleString()} small, {photos.tiers.preview.toLocaleString()} only as a preview. A smaller photo loads again at full size from its publisher when an article opens.</p>}
    <div className="unified-storage-setting">
      <span id="unified-storage-cold-tier">Move import records older than 30 days to Google Drive, compressed and encrypted. Each one leaves this computer only after Google Drive returns it intact, and opens again when needed.</span>
      <button type="button" role="switch" aria-checked={usage.settings.coldTier === 'on'} aria-labelledby="unified-storage-cold-tier" disabled={saving} className="unified-storage-switch" onClick={() => { void setSwitch('coldTier', usage.settings.coldTier !== 'on'); }}><span aria-hidden="true"/></button>
    </div>
    <div className="unified-storage-setting">
      <span id="unified-storage-cold-photos">Keep a copy of each article photo in Google Drive before it is made smaller on this computer, encrypted. When the publisher no longer has the photo, the Drive copy brings it back.</span>
      <button type="button" role="switch" aria-checked={usage.settings.coldPhotos === 'on'} aria-labelledby="unified-storage-cold-photos" disabled={saving} className="unified-storage-switch" onClick={() => { void setSwitch('coldPhotos', usage.settings.coldPhotos !== 'on'); }}><span aria-hidden="true"/></button>
    </div>
    <div className="unified-storage-setting">
      <span id="unified-storage-cold-files">Move chats, generated pictures and large files that nobody opened for 30 days to Google Drive, compressed and encrypted. Each one leaves this computer only after Google Drive returns it intact. Open it as before: it comes back in a moment.</span>
      <button type="button" role="switch" aria-checked={usage.settings.coldFiles === 'on'} aria-labelledby="unified-storage-cold-files" disabled={saving} className="unified-storage-switch" onClick={() => { void setSwitch('coldFiles', usage.settings.coldFiles !== 'on'); }}><span aria-hidden="true"/></button>
    </div>
    {switchError && <p role="alert">{switchError}</p>}
  </div>;
}

/** Data health of Unified Memory: each check names a defect class, its count and
 * examples, and each record type shows its coverage. Selecting an example opens that exact record. Read-only. */
export default function DataHealth({onSelect, initialCoverage}: {onSelect: (id: string) => void; initialCoverage?: {type?: string; key?: string}}) {
  const [report, setReport] = useState<(HealthReport & {counting?: boolean}) | null>(null);
  const [error, setError] = useState(''), [waiting, setWaiting] = useState(false);
  // The checks are counted in the background over every record; until the first count finishes the panel says so and
  // reads again every few seconds (one-shot timers), so it never waits on a whole-table read.
  useEffect(() => {
    const owner = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    let opened = false;
    const load = () => void read<(HealthReport & {counting?: boolean}) | {checking: true; counting: boolean; error?: string}>('/api/world-memory/health' + (opened ? '' : '?open=1'), owner.signal)
      .then(value => { if (owner.signal.aborted) return; opened = true;
        if ('checking' in value) { setWaiting(true); if (value.error) setError(value.error); else timer = setTimeout(load, 3000); return; }
        setWaiting(false); setReport(value); if (value.counting) timer = setTimeout(load, 5000); })
      .catch(reason => { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'Data health could not be read.'); });
    load();
    return () => { owner.abort(); if (timer) clearTimeout(timer); };
  }, []);
  const open = report?.checks.filter(item => item.count > 0) || [];
  return <div className="unified-library-health">
    {error ? <p role="alert">{error}</p> : !report ? <p role="status">{waiting ? 'Counting every record in the background for the first time. This view fills in when it finishes; other panels stay usable.' : 'Checking data health…'}</p> : <>
      {/* An empty count that is being made again says nothing yet. */}
      {report.counting && !report.liveObjects ? <p role="status">Counting records…</p> : <><p>{report.liveObjects.toLocaleString()} records · {report.liveSources.toLocaleString()} sources · {open.length ? `${open.length} of ${report.checks.length} checks need attention` : 'All checks pass'} · counted {countedWords(report.checkedAt)}{report.counting ? ' (counting again)' : report.addedSince ? ', before the latest records' : ''}</p>
      <ul>{report.checks.map(item => <li key={item.id} data-severity={item.count ? item.severity : 'ok'}>
        <div><strong>{item.title}</strong><span>{item.count ? item.count.toLocaleString() : 'None'}</span></div>
        {item.count > 0 && <><small>{item.fix}</small><div className="unified-library-health-examples">{item.examples.map(example => <button type="button" key={example.id} onClick={() => onSelect(example.id)}>{example.label}{example.detail ? ` · ${typeWords(example.detail)}` : ''}</button>)}</div></>}
      </li>)}</ul></>}</>}
    <StorageSizes/>
    <Coverage onSelect={onSelect} initial={initialCoverage}/>
  </div>;
}
