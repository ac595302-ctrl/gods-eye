import assert from 'node:assert/strict';
import fs from 'node:fs';

// The Sheet's parity checklist (F-407, plan §13: measured, not claimed): every feature that "works" or works "partly"
// names test files that exist, every gap names its step, every key in the Help panel is answered by the grid's own key
// handler (Mac and Windows), and the score written in the plan is the score this list and the engine give today.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { functionNames } = await import('../src/platform/sheets/shared/formula/functions/index');
const { SHEET_PARITY, parityScore, functionScore } = await import('../src/platform/sheets/parity/sheetParity');
const { sheetShortcuts } = await import('../src/platform/sheets/ui/sheetShortcuts');
const { sheetKey } = await import('../src/platform/sheets/ui/sheetKeys');
const published = (await import('../src/platform/sheets/parity/suiteFunctions.json', { with: { type: 'json' } })).default;

const failures: string[] = [];
const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };

// ---------- the checklist ----------
const features = new Set<string>();
for (const item of SHEET_PARITY) {
  check(!features.has(item.feature), `listed twice: ${item.feature}`);
  features.add(item.feature);
  if (item.status !== 'not-yet') {
    check(Boolean(item.tests?.length), `"${item.feature}" is marked ${item.status} without a test`);
    for (const file of item.tests ?? []) check(fs.existsSync(file), `"${item.feature}" names a test that does not exist: ${file}`);
  }
  if (item.status === 'partly') check(Boolean(item.note?.trim()), `"${item.feature}" is partly done without saying what is missing`);
  if (item.status !== 'works') check(Boolean(item.step), `"${item.feature}" is ${item.status} without the step that builds it`);
  // Users read the notes in the Help panel: no plan step codes there (the step is its own field).
  check(!/\bC\d[a-z]?(-\d+)?\b/.test(item.note ?? ''), `"${item.feature}" shows a plan step code to users: ${item.note}`);
}

// ---------- every key in the Help panel does something, and no two listed keys are the same press ----------
const fakeWorker = () => ({ onmessage: null, onerror: null, postMessage() {}, terminate() {} }) as unknown as Worker;
for (const mac of [true, false]) {
  const presses = new Map<string, string>();
  for (const group of sheetShortcuts(mac)) {
    for (const item of group.items) {
      if (!item.probe) continue;
      // The key's place (code) where given, as the handler reads it: Option changes the character on a Mac.
      const event = item.probe.event;
      const press = JSON.stringify([item.probe.editing, Boolean(item.probe.filter), Boolean(item.probe.list), event.code ?? event.key.toLowerCase(), Boolean(event.metaKey), Boolean(event.ctrlKey), Boolean(event.altKey), Boolean(event.shiftKey)]);
      check(!presses.has(press), `${mac ? 'Mac' : 'Windows'}: "${item.keys}" (${item.does}) is the same press as "${presses.get(press)}"`);
      presses.set(press, item.keys);
      const doc = emptySheetDocument(`keys-${mac}`, 'Keys');
      if (item.probe.filter) doc.sheets[0].filter = 'C3:D6';
      const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: null });
      const controller = new SheetController(session);
      controller.select({ row: 2, column: 2 });
      if (item.probe.editing) { controller.beginEdit({ text: item.probe.list ? '=SU' : '=A1' }); controller.setCaret?.(3); }
      const completion = item.probe.list ? { start: 1, end: 3, prefix: 'SU', items: ['SUM', 'SUMIF'] } : null;
      const handled = sheetKey(controller, { key: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...item.probe.event }, {
        page: 20, mac, completion, pick: 0, setPick: () => undefined, dismissCompletion: () => undefined, pasteValues: () => undefined, pasteFormats: () => undefined, openPasteSpecial: () => undefined, nextSheet: () => undefined, openMenu: () => undefined, openFilter: () => undefined, openFind: () => undefined, findAgain: () => true, toggleFormulaHelp: () => undefined, makeTable: () => undefined, openNote: () => undefined,
      });
      check(handled, `${mac ? 'Mac' : 'Windows'}: "${item.keys}" (${item.does}) is listed but the grid does not answer it`);
      if (item.probe.list) check(controller.edit?.text === '=SUM(', `${mac ? 'Mac' : 'Windows'}: "${item.keys}" does not take the chosen function`);
      session.dispose({ checkpoint: false });
    }
  }
}

// ---------- the score, and the plan saying the same ----------
const built = functionNames();
const excel = functionScore('Excel', published.excel.functions, built);
const sheets = functionScore('Google Sheets', published.sheets.functions, built);
const score = parityScore();
check(score.works + score.partly + score.notYet === score.total, 'the statuses add up to the list');
check(excel.total > 450 && sheets.total > 450, `the published lists look incomplete (${excel.total}, ${sheets.total})`);
const line = `daily features ${score.works} of ${score.total} work, ${score.partly} partly, ${score.notYet} not yet; functions ${excel.built} of ${excel.total} Excel, ${sheets.built} of ${sheets.total} Google Sheets`;
const plan = fs.readFileSync('docs/LIVE_DATASETS_AND_REPORT_WORKSPACE_PLAN_2026-12-07.md', 'utf8');
check(plan.includes(line), `the plan does not show the current score; write: "${line}"`);

assert.deepEqual(failures, [], `${failures.length} sheet parity checks failed:\n${failures.join('\n')}`);
console.log(`sheet parity: ${line}; every listed key answers`);
process.exit(0);
