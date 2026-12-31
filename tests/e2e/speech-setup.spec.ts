import { expect, test, type Page } from '@playwright/test';
import { fakeSpeech } from './helpers/speechServer';

// Speech on a computer without its own dictation (Windows, Linux): the setup with its named size, every state of a
// download, writing, and the plain answers. Fake microphone, fake speech server: no model, no download, no real recording.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
async function intel(page: Page) {
  await page.route('**/api/**', (route) => new URL(route.request().url()).pathname.endsWith('/conversations') ? route.fulfill({ json: { projects: [], conversations: [] } })
    : route.fulfill({ json: { ...engines, text: '', enabled: false, items: [], servers: [], automations: [] } }));
  const speech = await fakeSpeech(page);
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  return speech;
}
/** The browser's stand-in microphone beeps twice a second: a shorter recording can fall between two beeps and be silent. */
const HEARD = 1400;
const mic = (page: Page) => page.getByRole('button', { name: 'Dictate message', exact: true });
/** Every control of the popup is whole, inside the window and readable. */
async function fits(page: Page) {
  const seen = await page.getByRole('dialog', { name: 'Speech setup' }).evaluate((popup) => {
    const box = popup.getBoundingClientRect(), view = popup.ownerDocument.defaultView!;
    return { inside: box.left >= 0 && box.top >= 0 && box.right <= view.innerWidth && box.bottom <= view.innerHeight, sideways: popup.scrollWidth <= popup.clientWidth + 1,
      cut: [...popup.querySelectorAll('button,p,span,label,select')].filter((item) => item.scrollWidth > item.clientWidth + 1 && getComputedStyle(item).display !== 'inline' && item.tagName !== 'SELECT').map((item) => item.textContent) };
  });
  expect(seen).toEqual({ inside: true, sideways: true, cut: [] });
}

test('the setup names the size, starts only from its button, continues after a stop and leads to a written draft', async ({ page }, info) => {
  const speech = await intel(page), setup = page.getByRole('dialog', { name: 'Speech setup' });
  await page.getByLabel('Research question').fill('Draft.');
  expect(speech.calls, 'opening a screen asks nothing about speech').toEqual([]);
  await mic(page).click();
  await expect(setup.getByText('Writing speech needs a model on this computer. It downloads once (80 MB) and then works without a connection. Recordings stay on this computer.')).toBeVisible();
  expect(speech.calls.filter((call) => !call.startsWith('GET'))).toEqual([]);
  await fits(page); await page.screenshot({ path: info.outputPath('speech-needed.png') });
  await setup.getByRole('button', { name: 'Download speech model (80 MB)' }).click();
  speech.state.received = 24_000_000;
  await expect(setup.getByText('24 of 80 MB')).toBeVisible(); await fits(page);
  await page.screenshot({ path: info.outputPath('speech-downloading.png') });
  await setup.getByRole('button', { name: 'Stop' }).click();
  await expect(setup.getByRole('button', { name: 'Continue download (24 of 80 MB)' })).toBeVisible();
  // The connection is lost: what happened, and the same button goes on.
  await setup.getByRole('button', { name: 'Continue download (24 of 80 MB)' }).click();
  Object.assign(speech.state, { model: 'missing', received: 40_000_000, problem: 'There is no connection to the download server. The part that is here is kept.' });
  await expect(setup.getByRole('alert')).toHaveText('There is no connection to the download server. The part that is here is kept.'); await fits(page);
  // Controls change colour over 0.2 s: a picture taken at once shows a state no person sees.
  await page.evaluate(() => document.documentElement.classList.add('theme-dark')); await page.waitForTimeout(500); await page.screenshot({ path: info.outputPath('speech-lost-dark.png') });
  await setup.getByRole('button', { name: 'Continue download (40 of 80 MB)' }).click();
  Object.assign(speech.state, { model: 'ready', received: speech.state.total });
  await expect(setup.getByText('Speech is ready on this computer. Recordings stay here.')).toBeVisible();
  const asked = speech.calls.length; await page.waitForTimeout(2200); expect(speech.calls.length, 'a finished download is not asked about again').toBe(asked);
  await setup.getByLabel('Spoken language').selectOption('de'); await expect.poll(() => speech.state.language).toBe('de');
  await page.keyboard.press('Escape'); await expect(setup).toBeHidden(); await expect(mic(page)).toBeFocused();

  let go!: () => void; speech.hold = new Promise((resolve) => { go = resolve; });
  await mic(page).click(); await expect(page.getByText('Listening', { exact: true })).toBeVisible();
  await page.waitForTimeout(HEARD); await page.getByRole('button', { name: 'Finish dictation' }).click();
  await expect(page.getByText('Writing…', { exact: true })).toBeVisible(); await page.screenshot({ path: info.outputPath('speech-writing-dark.png') });
  go();
  await expect(page.getByLabel('Research question')).toHaveValue('Draft. What does the port report say?');
  expect(speech.waves[0].readUInt32LE(24)).toBe(16000);
});

test('the setup stays whole on a small window and closes with a press outside', async ({ page }, info) => {
  await intel(page); await page.setViewportSize({ width: 420, height: 720 });
  await mic(page).click(); await expect(page.getByRole('dialog', { name: 'Speech setup' })).toBeVisible(); await fits(page);
  await page.screenshot({ path: info.outputPath('speech-narrow.png') });
  // Send stays beside the microphone: it dropped to a row of its own at this width.
  const [send, own] = [(await page.getByRole('button', { name: 'Run research' }).boundingBox())!, (await mic(page).boundingBox())!];
  expect(Math.abs(send.y + send.height / 2 - own.y - own.height / 2)).toBeLessThan(6);
  await page.mouse.click(200, 40); await expect(page.getByRole('dialog', { name: 'Speech setup' })).toBeHidden();
});

test('no permission, no microphone, nothing heard and a failed model each get a plain answer; the draft stays', async ({ page }) => {
  const speech = await intel(page); speech.state.model = 'ready';
  await page.getByLabel('Research question').fill('Keep me.');
  const say = async () => { await mic(page).click(); await page.waitForTimeout(HEARD); await page.getByRole('button', { name: 'Finish dictation' }).click(); };
  await page.evaluate(() => { const own = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); let refuse = 2; navigator.mediaDevices.getUserMedia = async (input) => { refuse -= 1; if (refuse === 1) throw new DOMException('no', 'NotAllowedError'); if (refuse === 0) throw new DOMException('no', 'NotFoundError'); return own(input); }; });
  await mic(page).click(); await expect(page.getByRole('alert')).toHaveText(/Microphone access was denied\. Allow it in your browser or system privacy settings/);
  await mic(page).click(); await expect(page.getByRole('alert')).toHaveText('No microphone was found. Connect one, then try again.');
  speech.words = ''; await say(); await expect(page.getByRole('alert')).toHaveText('No speech recognized. Try again, closer to the microphone.');
  speech.fault = { status: 500, error: 'The speech could not be written on this computer. Try again.', problem: 'speech-failed' };
  await say(); await expect(page.getByRole('alert')).toHaveText('The speech could not be written on this computer. Try again.');
  await expect(page.getByLabel('Research question')).toHaveValue('Keep me.');
});

const memo = (parts: [number, number][]) => { // seconds and loudness
  const samples = parts.reduce((sum, [seconds]) => sum + seconds * 16000, 0), bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  let at = 44;
  for (const [seconds, level] of parts) for (let index = 0; index < seconds * 16000; index += 1, at += 2) bytes.writeInt16LE(Math.round(level * Math.sin(index / 7)), at);
  return bytes;
};
test('Echo writes a recording longer than three minutes in passages that are cut in the pauses', async ({ page }, info) => {
  const speech = await fakeSpeech(page); let passage = 0; speech.words = () => `Synthetic passage ${passage += 1}.`;
  await page.goto('/dashboard/echo'); await expect(page.getByRole('heading', { name: 'Echo Memos' })).toBeVisible();
  // 200 seconds: 55 of sound, 2 of silence, 100 of sound, 3 of silence, 40 of sound.
  await page.locator('input[type=file]').setInputFiles({ name: 'long-memo.wav', mimeType: 'audio/wav', buffer: memo([[55, 9000], [2, 0], [100, 9000], [3, 0], [40, 9000]]) });
  const write = page.getByRole('button', { name: 'Transcribe locally' });
  await expect(write).toBeEnabled({ timeout: 15000 }); await write.click();
  const setup = page.getByRole('region', { name: 'Speech to text' });
  await expect(setup.getByRole('button', { name: 'Download speech model (80 MB)' })).toBeVisible(); await page.screenshot({ path: info.outputPath('echo-needs-speech.png') });
  await setup.getByRole('button', { name: 'Download speech model (80 MB)' }).click();
  Object.assign(speech.state, { model: 'ready', received: speech.state.total });
  // The model is ready: the memo is written without another press.
  await expect(page.getByText(/^4 (passages|of 4 selected)$/)).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole('checkbox', { name: 'Select passage 0:00' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Select passage 0:56' })).toBeChecked();
  expect(speech.waves.every((wave) => wave.length <= 44 + 60 * 32000)).toBe(true);
  expect(speech.waves.reduce((sum, wave) => sum + (wave.length - 44) / 32000, 0)).toBeGreaterThan(194);
  await page.screenshot({ path: info.outputPath('echo-long-memo.png') });
});

test('sound and clips open in the page when the server has no tool for them', async ({ page }) => {
  const speech = await fakeSpeech(page, { model: 'ready' }); speech.words = 'From the clip.';
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.route('**/api/radio/transcribe/one', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'X-Speech-About': encodeURIComponent('{"heardAt":"2026-12-21T10:00:00.000Z","station":"Radio Größe"}') }, body: memo([[2, 9000]]) }));
  await page.route('**/api/radio/transcribe/two', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from('no sound at all') }));
  const read = await page.evaluate(async () => {
    const client = '/src/platform/speech/client/speechClient.ts', media = '/src/platform/speech/client/openMedia.ts';
    const { speechFrom } = await import(/* @vite-ignore */ client), { openMedia } = await import(/* @vite-ignore */ media);
    const text = await speechFrom(await fetch('/api/radio/transcribe/one', { method: 'POST' }), 'failed');
    const refused = await speechFrom(await fetch('/api/radio/transcribe/two', { method: 'POST' }), 'failed').catch((error: Error) => error.message);
    // A clip of one second, drawn and recorded in the page: pictures and a tone.
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180; const brush = canvas.getContext('2d')!;
    const context = new AudioContext(), tone = context.createOscillator(), out = context.createMediaStreamDestination(); tone.connect(out); tone.start();
    const recorder = new MediaRecorder(new MediaStream([...canvas.captureStream(20).getTracks(), ...out.stream.getTracks()]), { mimeType: 'video/webm' }), parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data); recorder.start();
    for (let step = 0; step < 24; step += 1) { brush.fillStyle = `hsl(${step * 15} 70% 50%)`; brush.fillRect(0, 0, 320, 180); await new Promise((resolve) => setTimeout(resolve, 50)); }
    await new Promise((resolve) => { recorder.onstop = resolve; recorder.stop(); }); await context.close();
    const opened = await openMedia(new Blob(parts, { type: 'video/webm' }), true).catch((error: Error) => ({ error: error.message }));
    return { text, refused, opened: 'error' in opened ? opened : { sound: opened.sound?.byteLength, frames: opened.frames.map((frame: Blob) => frame.type), seconds: opened.seconds } };
  });
  expect(read.text).toEqual({ heardAt: '2026-12-21T10:00:00.000Z', station: 'Radio Größe', text: 'From the clip.' });
  expect(read.refused).toBe('This file has no sound that can be opened here.');
  expect(read.opened).toMatchObject({ frames: Array(6).fill('image/jpeg') });
  expect((read.opened as { sound: number }).sound).toBeGreaterThan(20000);
});

test('Settings shows the speech model, its licence, its language and its removal', async ({ page }, info) => {
  const speech = await fakeSpeech(page, { model: 'ready', received: 79_664_191 });
  await page.goto('/dashboard/echo'); await expect(page.getByRole('heading', { name: 'Echo Memos' })).toBeVisible();
  await page.getByTestId('sidebar-settings').click();
  const section = page.getByRole('region', { name: 'Speech to text settings' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText('Speech is ready on this computer. Recordings stay here.')).toBeVisible(); await expect(section.getByText(/Whisper base, Apache-2\.0 licence/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('speech-settings.png') });
  await section.getByRole('button', { name: 'Remove model (80 MB)' }).click();
  await expect(section.getByRole('button', { name: 'Download speech model (80 MB)' })).toBeVisible(); expect(speech.calls).toContain('DELETE model');
  await page.getByRole('radio', { name: 'Dark', exact: true }).click(); await expect(page.locator('html')).toHaveClass(/theme-dark/);
  await section.scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await page.screenshot({ path: info.outputPath('speech-settings-dark.png') });
});
