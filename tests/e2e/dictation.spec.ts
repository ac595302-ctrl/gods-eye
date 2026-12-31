import { expect, test } from '@playwright/test';
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
async function fixture(page: any, delayedPrepare = false) {
  await page.addInitScript(({ delayedPrepare }: { delayedPrepare: boolean }) => {
    const state = (window as any).dictationTest = { bytes: 0, transcripts: 0, cancelled: 0, streams: [] as MediaStream[], resolvePrepare: null as any };
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async input => { const stream = await get(input); state.streams.push(stream); return stream; };
    (window as any).desktopDictation = {
      prepare: () => delayedPrepare ? new Promise(resolve => { state.resolvePrepare = () => resolve({ provider: 'Local test speech' }); }) : Promise.resolve({ provider: 'Local test speech' }),
      transcribe: async (_id: string, audio: ArrayBuffer) => {
        state.bytes = audio.byteLength; state.transcripts++;
        if (new DataView(audio).getUint32(24, true) !== 16000) throw Error('Invalid sample rate');
        await new Promise(resolve => setTimeout(resolve, 150));
        return { text: 'Investigate the evidence.', provider: 'Local test speech' };
      },
      cancel: async () => { state.cancelled++; },
    };
  }, { delayedPrepare });
  await page.route('**/api/**', async (route: any) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    return route.fulfill({ json: { ...engines, text: '', enabled: false, items: [], servers: [], automations: [] } });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
}

test('shared mic shows a real waveform, releases capture and appends an editable draft without sending', async ({ page }, info) => {
  const requests: string[] = []; page.on('request', request => { if (request.url().endsWith('/feed/run')) requests.push(request.url()); });
  await fixture(page);
  await page.getByLabel('Research question').fill('Existing draft.');
  await page.getByRole('button', { name: 'Dictate message', exact: true }).click();
  await expect(page.getByText('Listening', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run research' })).toBeDisabled();
  await expect(page.locator('.ai-dictation canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).dictationTest.streams.length)).toBe(1);
  await page.waitForTimeout(350);
  await page.screenshot({ path: info.outputPath('intel-dictation-listening.png') });
  await page.getByRole('button', { name: 'Finish dictation' }).click();
  await expect(page.getByLabel('Research question')).toHaveValue('Existing draft. Investigate the evidence.');
  await expect(page.getByRole('button', { name: 'Dictate message', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).dictationTest.streams.every((stream: MediaStream) => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
  const bytes = await page.evaluate(() => (window as any).dictationTest.bytes);
  expect(bytes).toBeGreaterThan(44); expect(bytes).toBeLessThanOrEqual(1920044);
  expect(requests).toEqual([]);
  await page.screenshot({ path: info.outputPath('intel-dictation-draft.png') });
});

test('cancel before permissions settle never opens the microphone or alters the draft', async ({ page }) => {
  await fixture(page, true);
  await page.getByLabel('Research question').fill('Keep my draft.');
  await page.getByRole('button', { name: 'Dictate message', exact: true }).click();
  // The first wait is the speech check (prepare); the microphone is opened only after it.
  await expect(page.getByText('Checking speech support…')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel dictation' }).click();
  await page.evaluate(() => (window as any).dictationTest.resolvePrepare());
  await expect(page.getByRole('button', { name: 'Dictate message', exact: true })).toBeVisible();
  await expect(page.getByLabel('Research question')).toHaveValue('Keep my draft.');
  expect(await page.evaluate(() => (window as any).dictationTest.streams.length)).toBe(0);
  expect(await page.evaluate(() => (window as any).dictationTest.transcripts)).toBe(0);
});

test('switching chats or pressing Escape discards recordings and releases every track', async ({ page }) => {
  await fixture(page);
  await page.getByRole('button', { name: 'Dictate message', exact: true }).click();
  await expect(page.getByText('Listening', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Dictate message', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Dictate message', exact: true }).click();
  await expect(page.getByText('Listening', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New chat', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Dictate message', exact: true })).toBeVisible();
  await expect(page.getByLabel('Research question')).toHaveValue('');
  expect(await page.evaluate(() => (window as any).dictationTest.streams.every((stream: MediaStream) => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
  expect(await page.evaluate(() => (window as any).dictationTest.transcripts)).toBe(0);
});
