import { expect, test, type Locator, type Page } from '@playwright/test';
import { openFeatureWindow } from './helpers/sidebarWindow';

// Run with GODS_EYE_WORKSPACE_DB and GODS_EYE_WORLD_MEMORY_DIR in a fresh
// temporary directory. Playwright supplies a new, non-user browser context.
const storageKey = 'gods-eye-notepad-store';
const auditKey = 'e2e-notepad-storage-writes';
const notes = Array.from({ length: 48 }, (_, index) => ({
  id: `synthetic-note-${index.toString().padStart(2, '0')}`,
  kind: 'note',
  title: `Synthetic retained note ${index}`,
  body: `Synthetic body ${index}: no personal or provider data.`,
  tags: ['synthetic'],
  attachments: [],
  sourceRefs: [],
  pinned: false,
  completed: false,
  // Match the persistence adapter's canonical newest-first ordering.
  createdAt: 1_700_000_000_000 - index,
  updatedAt: 1_700_000_000_000 - index,
  lastMemoryId: null,
}));
const initialState = { notes, activeNoteId: notes[17].id };
const initialStorage = JSON.stringify({ state: initialState, version: 2 });
const bodyPlaceholder = /Write here, or paste/;

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 1000 } });

async function isolate(page: Page, seededStorage = initialStorage) {
  const forbiddenModules: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (/\/src\/features\/neural-map\/ui\//.test(url.pathname)) {
      forbiddenModules.push(url.pathname);
      return route.abort('blockedbyclient');
    }
    if (url.origin !== origin) return route.abort('blockedbyclient');
    if (/^\/(api|auth)(\/|$)/.test(url.pathname)) {
      return route.fulfill({ status: 503, json: { error: 'Synthetic offline E2E fixture' } });
    }
    return route.continue();
  });
  await page.addInitScript(({ storageKey, auditKey, initialStorage }) => {
    // The session marker prevents reload from concealing data loss by reseeding.
    if (!sessionStorage.getItem('e2e-notepad-seeded')) {
      localStorage.setItem(storageKey, initialStorage);
      sessionStorage.setItem('e2e-notepad-seeded', 'true');
      sessionStorage.setItem(auditKey, '[]');
    }
    const setItem = Storage.prototype.setItem;
    const removeItem = Storage.prototype.removeItem;
    const clear = Storage.prototype.clear;
    const record = (operation: string, value?: string) => {
      const writes = JSON.parse(sessionStorage.getItem(auditKey) || '[]');
      writes.push({ operation, value });
      setItem.call(sessionStorage, auditKey, JSON.stringify(writes));
    };
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === storageKey) record('setItem', value);
      return setItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      if (this === localStorage && key === storageKey) record('removeItem');
      return removeItem.call(this, key);
    };
    Storage.prototype.clear = function () {
      if (this === localStorage) record('clear');
      return clear.call(this);
    };
  }, { storageKey, auditKey, initialStorage: seededStorage });
  return forbiddenModules;
}

async function snapshot(page: Page) {
  return page.evaluate(async ({ storageKey, auditKey }) => {
    // Inspect only this synthetic fixture's real store; never replace the app.
    const modulePath = '/src/store/useNotepadStore.ts';
    const { useNotepadStore } = await import(/* @vite-ignore */ modulePath);
    const { notes, activeNoteId } = useNotepadStore.getState();
    return {
      state: { notes, activeNoteId },
      raw: localStorage.getItem(storageKey),
      writes: JSON.parse(sessionStorage.getItem(auditKey) || '[]'),
    };
  }, { storageKey, auditKey });
}

async function expectRetained(page: Page, surface: Page | Locator = page) {
  await expect(surface.getByPlaceholder('Note title')).toHaveValue(notes[17].title);
  await expect(surface.getByPlaceholder(bodyPlaceholder)).toHaveValue(notes[17].body);
  expect(await snapshot(page)).toEqual({ state: initialState, raw: initialStorage, writes: [] });
}

test('ordinary sidebar Notepad windows never write or evict any of 48 retained notes', async ({ page }) => {
  const forbiddenModules = await isolate(page);
  await page.goto('/dashboard/notepad');
  await expectRetained(page);

  for (let opening = 0; opening < 3; opening += 1) {
    await openFeatureWindow(page, 'notepad');
    const window = page.getByRole('dialog').filter({ has: page.getByPlaceholder(bodyPlaceholder) });
    await expect(window).toBeVisible();
    await expectRetained(page, window);
    // Exercise a normal local React rerender, without editing or selecting notes.
    await window.getByPlaceholder('Search notes and goals…').fill('Synthetic');
    await expectRetained(page, window);
    await window.getByRole('button', { name: /^Close / }).click();
    await expect(window).toHaveCount(0);
    await expectRetained(page);
  }

  await page.reload();
  await expectRetained(page);
  expect(forbiddenModules).toEqual([]);
});

test('real context handoff imports exactly once into the mounted Notepad window', async ({ page }) => {
  // Separate below-cap fixture: an intentional import must add, not evict.
  const positiveState = { notes: notes.slice(0, 2), activeNoteId: notes[0].id };
  const positiveStorage = JSON.stringify({ state: positiveState, version: 2 });
  const forbiddenModules = await isolate(page, positiveStorage);
  await page.goto('/dashboard/notepad');
  await expect(page.getByPlaceholder('Note title')).toHaveValue(notes[0].title);
  expect(await snapshot(page)).toEqual({ state: positiveState, raw: positiveStorage, writes: [] });
  const context = { source: 'Synthetic E2E handoff', title: 'Meaningful fixture', finding: 'Synthetic evidence only.' };
  const expectedBody = `Context: ${context.source} — ${context.title}\n\n\`\`\`json\n\n${JSON.stringify(context, null, 2)}\n\n\`\`\``;
  // No visible context producer is needed: use the actual app API and actual
  // WindowRenderer/Notepad, not a helper-only test or a mocked React component.
  const windowId = await page.evaluate(async context => {
    const modulePath = '/src/store/useAppStore.ts';
    const { useAppStore } = await import(/* @vite-ignore */ modulePath);
    return useAppStore.getState().openWindow('notepad', 'Synthetic context handoff', context);
  }, context);
  expect(windowId).toBeTruthy();
  const window = page.getByRole('dialog', { name: 'Synthetic context handoff', exact: true });
  await expect(window.getByPlaceholder('Note title')).toHaveValue('Imported app context');
  await expect(window.getByPlaceholder(bodyPlaceholder)).toHaveValue(expectedBody);
  // State paints before the owned deferred persistence flush. Await the actual
  // durable write; fast rendering must not make this exactly-once test race it.
  await expect.poll(async () => (await snapshot(page)).writes.length).toBe(1);
  const imported = await snapshot(page);
  expect(imported.state.notes).toHaveLength(3);
  const added = imported.state.notes.filter((note: { id: string }) => !notes.some(seed => seed.id === note.id));
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ title: 'Imported app context', body: expectedBody, tags: ['app-context'] });
  expect(imported.state.activeNoteId).toBe(added[0].id);
  expect(imported.state.notes.slice(1)).toEqual(positiveState.notes);
  expect(imported.writes).toHaveLength(1);
  expect(imported.writes[0].operation).toBe('setItem');
  expect(JSON.parse(imported.raw!)).toEqual({ state: imported.state, version: 2 });

  const editor = await window.getByPlaceholder(bodyPlaceholder).elementHandle();
  await window.getByPlaceholder('Search notes and goals…').fill('Imported');
  // A new launchData object on this same mounted window must not import again.
  await page.evaluate(async ({ windowId, context }) => {
    const modulePath = '/src/store/useAppStore.ts';
    const { useAppStore } = await import(/* @vite-ignore */ modulePath);
    useAppStore.getState().updateWindow(windowId, {
      title: 'Synthetic context updated', data: { ...context, finding: 'Second synthetic finding.' },
    });
  }, { windowId, context });
  const updatedWindow = page.getByRole('dialog', { name: 'Synthetic context updated', exact: true });
  await expect(updatedWindow).toBeVisible();
  await expect(updatedWindow.getByPlaceholder(bodyPlaceholder)).toHaveValue(expectedBody);
  expect(await editor!.evaluate(element => element.isConnected)).toBe(true);
  expect(await snapshot(page)).toEqual(imported);
  await updatedWindow.getByRole('button', { name: 'Close Synthetic context updated', exact: true }).click();
  await expect(updatedWindow).toHaveCount(0);
  await expect(page.getByPlaceholder(bodyPlaceholder)).toHaveValue(expectedBody);
  expect(await snapshot(page)).toEqual(imported);
  expect(forbiddenModules).toEqual([]);
});

test('a full notebook refuses new items, retains incoming context, and imports only after an explicit removal',async({page},info)=>{
 await isolate(page);await page.goto('/dashboard/notepad');await expectRetained(page);
 await page.locator('.notepad-rail').getByRole('button',{name:'Note',exact:true}).click();await expect(page.getByRole('alert')).toContainText('48-item limit');await expectRetained(page);
 const context={source:'Synthetic retained source',title:'Pending evidence',finding:'Keep the complete incoming context.'};
 const windowId=await page.evaluate(async context=>{const path='/src/store/useAppStore.ts';const {useAppStore}=await import(/* @vite-ignore */ path);return useAppStore.getState().openWindow('notepad','Synthetic full notebook handoff',context);},context);
 expect(windowId).toBeTruthy();const window=page.getByRole('dialog',{name:'Synthetic full notebook handoff',exact:true});await expect(window.getByRole('alert')).toContainText('48-item limit');await expect(window.getByRole('textbox',{name:'Pending app context'})).toContainText('Keep the complete incoming context.');await expectRetained(page,window);await window.getByRole('button',{name:'Retry context import',exact:true}).click();await expectRetained(page,window);await window.screenshot({path:info.outputPath('notepad-full-pending-context-actual-synthetic.png')});
 await window.getByRole('button',{name:'Move note to Trash',exact:true}).click();await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye-local-trash-v1')||'[]').filter((entry:any)=>entry.kind==='note').length)).toBe(1);await window.getByRole('button',{name:'Retry context import',exact:true}).click();await expect(window.getByPlaceholder('Note title')).toHaveValue('Imported app context');await expect(window.getByRole('textbox',{name:'Pending app context'})).toHaveCount(0);await expect.poll(async()=>{const value=await snapshot(page);return JSON.parse(value.raw!).state.notes.some((note:any)=>note.title==='Imported app context');}).toBe(true);
 const after=await snapshot(page);expect(after.state.notes).toHaveLength(48);expect(after.state.notes.filter((note:any)=>notes.some(seed=>seed.id===note.id))).toHaveLength(47);expect(after.state.notes.some((note:any)=>note.id===notes[17].id)).toBe(false);expect(after.state.notes.find((note:any)=>note.title==='Imported app context').body).toContain('Keep the complete incoming context.');
 await page.reload();await expect(page.getByPlaceholder('Note title')).toHaveValue('Imported app context');expect((await snapshot(page)).state.notes).toHaveLength(48);
});

test('Command Center preserves its quick-entry draft when the shared notebook is full',async({page})=>{
 await isolate(page);await page.goto('/dashboard');
 // Without goals the widget opens on the latest notes, so the person chooses Goals first.
 await page.getByRole('region',{name:'Workspace widget'}).getByRole('button',{name:'Goals',exact:true}).click();
 const input=page.getByRole('textbox',{name:'Add a goal',exact:true});await expect(input).toBeVisible();await input.fill('Keep this pending workspace goal');await page.getByRole('button',{name:'Add goal',exact:true}).click();await expect(page.getByRole('alert').filter({hasText:'48-item limit'})).toBeVisible();await expect(input).toHaveValue('Keep this pending workspace goal');expect(await snapshot(page)).toEqual({state:initialState,raw:initialStorage,writes:[]});
});
