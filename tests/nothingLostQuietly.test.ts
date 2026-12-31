import assert from 'node:assert/strict';
import { createDebouncedQuotaSafeStorage } from '../src/store/safeStorage';
import { isStorageFull, subscribeStorageHealth } from '../src/store/storageHealth';
import { createNotepadPictures, type PictureStore } from '../src/store/notepadPictures';
import { HUB_TEXT_LIMIT, hubOutgoingText, hubTooLong } from '../src/features/external-apps/shared/hub';
import { computeCalc } from '../src/shared/investigationThesis';
import { readMailHeaders } from '../src/features/tactical-tools/runtime/mailHeaders';
import { handPendingFiles, pendingFilesFor } from '../src/features/intel-search/runtime/execution/intelPendingContext';
import { heardFrom, leaveTranscriptLine, transcribeStation } from '../src/features/global-feed/ui/radio/radioAsk';
import { useAppStore } from '../src/store/useAppStore';
import { useNotificationStore } from '../src/store/useNotificationStore';

// Work that was lost, stuck or hidden without a word (24 Dec 2026). SYNTHETIC values; no network, no model.
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

{ // A full device keeps the newest words in the window, says so, and writes them as soon as there is room.
  const kept = new Map<string, string>(); let full = false, heard = 0;
  const device = { get length() { return kept.size; }, clear: () => kept.clear(), key: () => null, getItem: (name: string) => kept.get(name) ?? null, removeItem: (name: string) => { kept.delete(name); },
    setItem: (name: string, value: string) => { if (full) throw new DOMException('full', 'QuotaExceededError'); kept.set(name, value); } } as Storage;
  Object.assign(globalThis, { window: { localStorage: device, addEventListener: () => {}, dispatchEvent: () => true }, document: { addEventListener: () => {}, visibilityState: 'visible' } });
  const stop = subscribeStorageHealth(() => { heard += 1; });
  const storage = createDebouncedQuotaSafeStorage(undefined, 60_000);
  storage.setItem('notes', '"one"'); storage.flushPending('notes');
  assert.equal(kept.get('notes'), '"one"'); assert.equal(isStorageFull('notes'), false);
  full = true; storage.setItem('notes', '"two"'); storage.flushPending('notes');
  assert.equal(kept.get('notes'), '"one"', 'the last good copy stays on the device');
  assert.equal(storage.getItem('notes'), '"two"', 'the newest words are still in the window');
  assert.equal(isStorageFull('notes'), true); storage.flushPending('notes'); assert.equal(heard, 1, 'it is told once, not at every try');
  full = false; storage.flushPending('notes');
  assert.equal(kept.get('notes'), '"two"', 'and they are written when there is room'); assert.equal(isStorageFull('notes'), false); assert.equal(heard, 2);
  storage.clear(); stop();
  Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'document');
}

{ // The pictures of notes: one row each, written once; the notebook names a picture only when its row is there.
  type P = { id: string; dataUrl: string; stored?: boolean }; type N = { id: string; attachments: P[] };
  const rows = new Map<string, { dataUrl: string; at: number }>(); let refuse = false, writes = 0, clock = 1_000;
  const store: PictureStore = {
    put: async (id, dataUrl, at) => { if (refuse) throw new Error('refused'); writes += 1; rows.set(id, { dataUrl, at }); },
    get: async ids => new Map(ids.flatMap(id => rows.has(id) ? [[id, rows.get(id)!.dataUrl] as const] : [])),
    list: async () => [...rows].map(([id, { at }]) => ({ id, at })), remove: async ids => { for (const id of ids) rows.delete(id); },
  };
  let notes: N[] = [], saves = 0, trash: string | null = '';
  const pictures = createNotepadPictures<N>({ getNotes: () => notes, setNotes: change => { notes = change(notes); }, save: () => { saves += 1; }, raw: () => trash }, store, () => clock);
  const picture = (id: string): P => ({ id, dataUrl: `data:${id}` });
  refuse = true; notes = [{ id: 'n', attachments: [picture('a')] }]; await pictures.keepNew();
  assert.deepEqual(pictures.forNotebook(notes[0].attachments[0]), picture('a'), 'without a row the picture stays inside the notebook'); assert.equal(saves, 0);
  refuse = false; notes = [{ id: 'n', attachments: [picture('a'), picture('b')] }]; await pictures.keepNew();
  assert.equal(writes, 2); assert.equal(saves, 1); assert.deepEqual(pictures.forNotebook(notes[0].attachments[0]), { id: 'a', dataUrl: '', stored: true });
  notes = [...notes]; await pictures.keepNew(); assert.equal(writes, 2, 'typing writes no picture again');
  // Another window read the notebook: the names come back with their pictures; a row that is gone is said.
  notes = [{ id: 'n', attachments: [{ id: 'a', dataUrl: '', stored: true }, { id: 'gone', dataUrl: '', stored: true }] }];
  const read = store.get;
  store.get = async () => { throw Error('transaction interrupted'); };
  await pictures.fill();
  assert.equal(pictures.isLost('a'), false, 'a temporary failure cannot prove a picture is lost');
  store.get = read;
  await pictures.fill();
  assert.equal(notes[0].attachments[0].dataUrl, 'data:a'); assert.equal(pictures.isLost('gone'), true); assert.equal(pictures.isLost('a'), false);
  // A note in Trash names its picture, so the sweep leaves it; without a name it goes after a day, and never before.
  notes = []; await pictures.keepNew(); trash = '{"attachments":[{"id":"a"}]}'; await pictures.sweep(); assert.deepEqual([...rows.keys()], ['a', 'b'], 'nothing younger than a day is removed');
  clock += 25 * 3_600_000;
  const keep = trash;
  trash = null; await pictures.sweep(); assert.equal(rows.size, 2, 'an unreadable notebook or recovery list blocks the entire sweep');
  trash = keep; await pictures.sweep(); assert.deepEqual([...rows.keys()], ['a']);
  notes = [{ id: 'n', attachments: [{ id: 'a', dataUrl: '', stored: true }] }]; await pictures.keepNew(); await settle(); assert.equal(notes[0].attachments[0].dataUrl, 'data:a', 'back from Trash with its picture');
  // A picture that comes back after its row was removed is written again before it is only named.
  const b = picture('b'); notes = [{ id: 'm', attachments: [b] }]; const before = writes, work = pictures.keepNew(); assert.equal(pictures.forNotebook(b).dataUrl, 'data:b'); await work; assert.equal(writes, before + 1); assert.equal(rows.has('b'), true);
}

{ // A message is never cut: the limit is on what goes out, with the link in it.
  const link = { url: 'https://example.test/story', title: 'A story' };
  assert.equal(hubTooLong('discord', 'x'.repeat(HUB_TEXT_LIMIT.discord)), '');
  assert.equal(hubTooLong('discord', 'x'.repeat(2003)), 'Discord takes 2,000 characters in one message. This one is 3 too long.');
  const words = 'x'.repeat(4090); assert.equal(hubTooLong('telegram', hubOutgoingText('telegram', words)), ''); assert.match(hubTooLong('telegram', hubOutgoingText('telegram', words, link)), /too long/);
  assert.equal(hubOutgoingText('slack', 'a < b', link), 'a &lt; b\n<https://example.test/story|A story>');
}

{ // A change from zero or from a loss is a difference, not a percentage.
  const calc = (first: number, last: number) => computeCalc({ measure: 'm', op: 'change', from: '2026-12-01' }, [{ id: 'm', label: 'Net income', unit: 'USD', source: { title: 'T', publisher: 'P', url: 'https://example.test' }, points: [['2026-12-01', first], ['2026-12-02', last]] }] as never, '2026-12-03T00:00:00Z');
  const up = calc(-10, -5); assert.equal(up.ok && up.value, 5); assert.match(calc(-10, -5).text, /no percentage/); assert.doesNotMatch(calc(0, 5).text, /Infinity|%/); assert.match(calc(10, 15).text, /\+50\.0%/);
}

{ // The mail check reads the reader's own provider, whose header is on top.
  const head = (first: string, second: string) => readMailHeaders(`Received: from a.example (a.example [192.0.2.1]) by b.example; Thu, 24 Dec 2026 10:00:00 +0000\nAuthentication-Results: own.example; spf=${first}\nAuthentication-Results: other.example; spf=${second}\nFrom: a@a.example\nSubject: x\n`, new Date('2026-12-24T12:00:00Z'));
  const result = (first: string, second: string) => head(first, second).extra!.checks.map(check => [check.name, check.result]);
  assert.deepEqual(result('pass', 'fail'), [['SPF', 'pass']]); assert.deepEqual(result('fail', 'pass'), [['SPF', 'fail']]);
}

{ // The pictures of a note belong to one handoff.
  const file = new File(['x'], 'a.png'); handPendingFiles(5, [file]);
  assert.deepEqual(pendingFilesFor(5), [file]); assert.deepEqual(pendingFilesFor(6), []); assert.deepEqual(pendingFilesFor(undefined), []);
}

{ // Radio: one station at a time, the others wait in line, and each keeps its own result.
  const answers = new Map<string, (response: Response) => void>(), asked: string[] = [];
  globalThis.fetch = (async (url: string) => { const id = String(url).split('/').at(-1)!; asked.push(id); return new Promise<Response>(resolve => answers.set(id, resolve)); }) as typeof fetch;
  const station = (id: string) => ({ id, name: `Station ${id}`, stream: 'https://example.test/s', homepage: '', favicon: '', tags: [], country: '', countryCode: '', language: '' }) as never;
  const say = async (id: string, text: string) => { answers.get(id)!(new Response(JSON.stringify({ text, heardAt: '2026-12-24T10:00:00Z' }), { headers: { 'content-type': 'application/json' } })); await settle(); };
  for (const id of ['a', 'b', 'c', 'b']) transcribeStation(station(id));
  assert.deepEqual(asked, ['a']);
  assert.deepEqual(heardFrom('b'), { stationId: 'b', state: 'waiting', behind: 'Station a' }); assert.deepEqual(heardFrom('c'), { stationId: 'c', state: 'waiting', behind: 'Station b' });
  leaveTranscriptLine('b'); assert.equal(heardFrom('b'), null); assert.deepEqual(heardFrom('c'), { stationId: 'c', state: 'waiting', behind: 'Station a' });
  await say('a', 'First.'); assert.deepEqual(asked, ['a', 'c']); assert.equal(heardFrom('c')?.state, 'working');
  const first = heardFrom('a'); assert.equal(first?.state === 'done' && first.text, 'First.', 'the first station keeps its words');
  await say('c', 'Third.'); const third = heardFrom('c'); assert.equal(third?.state === 'done' && third.text, 'Third.'); assert.deepEqual(asked, ['a', 'c'], 'the one that left is not asked');
}

{ // External Apps: a later place is a whole request, and the same place twice opens twice.
  Object.assign(globalThis, { window: { innerWidth: 1440, innerHeight: 900 } });
  const data = () => useAppStore.getState().windows.find(window => window.type === 'flash-wire')!.data as Record<string, unknown>;
  useAppStore.getState().openWindow('flash-wire', 'External Apps', { tab: 'messages', chat: { app: 'slack', placeId: '1' }, sequence: 1 });
  useAppStore.getState().openWindow('flash-wire', 'External Apps', { tab: 'connections', connect: 'discord' });
  assert.equal(data().tab, 'connections'); assert.equal(data().chat, undefined, 'the earlier chat does not stay'); const at = data().sequence as number; assert.ok(at > 1);
  await settle(); useAppStore.getState().openWindow('flash-wire', 'External Apps', { tab: 'connections', connect: 'discord' }); assert.ok((data().sequence as number) > at);
  const kept = data().sequence; useAppStore.getState().openWindow('flash-wire', 'External Apps'); assert.equal(data().sequence, kept, 'a plain opening changes nothing');
}

{ // Cleared notifications come back once.
  const entry = (id: string) => ({ id, featureId: 'system', level: 'info', title: id, createdAt: 1 }) as never;
  useNotificationStore.setState({ history: [entry('new')] }); useNotificationStore.getState().putBackNotifications([entry('old'), entry('new')]); useNotificationStore.getState().putBackNotifications([entry('old')]);
  assert.deepEqual(useNotificationStore.getState().history.map(item => item.id), ['new', 'old']);
}
console.log('nothingLostQuietly: full storage, pictures of notes, message limits, changes from zero, mail checks, radio line, External Apps places and cleared notifications');
process.exit(0);
