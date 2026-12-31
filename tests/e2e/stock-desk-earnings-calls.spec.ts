import { expect, test } from '@playwright/test';

// Earnings call room (owner, 24 Nov 2026). SYNTHETIC calendar, SEC answer and speech: a fake audio device, a desktop
// speech bridge stub and mocked routes; nothing leaves the fixture and no model runs.
const today = new Date().toISOString().slice(0, 10);
const found = { state: 'found', filing: { accession: '0000000001-26-000042', url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000042/d8k.htm', indexUrl: 'https://www.sec.gov/x-index.htm', acceptedAt: new Date().toISOString(), filedDate: today },
  document: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000042/dex991.htm', webcasts: ['https://investors.example.com/events'],
  figures: [{ kind: 'eps', value: 1.05, unit: 'per_share', basis: 'GAAP', sentence: 'GAAP diluted earnings per share were $1.05, compared with $0.98 a year ago.' },
    { kind: 'eps', value: 1.32, unit: 'per_share', basis: 'adjusted', sentence: 'Non-GAAP diluted earnings per share were $1.32.' },
    { kind: 'revenue', value: 12.4, unit: 'billion', basis: 'not stated', sentence: 'Revenue of $12.4 billion, up 9% year over year.' },
    { kind: 'guidance', basis: 'adjusted', sentence: 'For the fourth quarter, the company expects revenue of $12.8 billion to $13.1 billion.' }] };
found['comparisons' as never] = [{ figure: found.figures[1], consensus: 1.28, difference: 0.04, outcome: 'beat' }, { figure: found.figures[0], consensus: 1.28, difference: -0.23, outcome: 'miss' }] as never;

test('Calls: this week from the calendar, results with beat or miss, a local transcript kept in Memory, Ask Codex drafted', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const saves: any[] = [], snapshots: string[] = [];
  await page.addInitScript(() => {
    (window as any).callTest = { transcripts: 0, shares: 0 };
    // SYNTHETIC audio input: a 440 Hz tone from the page's own audio graph. In this test browser the operating system's
    // microphone permission never answers, so getUserMedia would wait for ever.
    navigator.mediaDevices.getUserMedia = async () => { const context = new AudioContext(), tone = context.createOscillator(), out = context.createMediaStreamDestination(); tone.connect(out); tone.start(); return out.stream; };
    // SYNTHETIC computer sound: the desktop app's share (a screen picture plus loopback audio) as a canvas track and a tone.
    navigator.mediaDevices.getDisplayMedia = async () => { (window as any).callTest.shares++; const context = new AudioContext(), tone = context.createOscillator(), out = context.createMediaStreamDestination(); tone.connect(out); tone.start();
      const canvas = document.createElement('canvas'); return new MediaStream([...canvas.captureStream(1).getVideoTracks(), ...out.stream.getAudioTracks()]); };
    (window as any).desktopDictation = { prepare: async () => ({ provider: 'Local test speech' }), cancel: async () => {},
      transcribe: async (_id: string, audio: ArrayBuffer) => { (window as any).callTest.transcripts++; if (new DataView(audio).getUint32(24, true) !== 16000) throw Error('Invalid sample rate');
        return { text: 'Revenue grew 9 percent and we are raising our full-year guidance on strong demand.', provider: 'Local test speech' }; } };
  });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/calendar/earnings') return route.fulfill({ json: [
      { symbol: 'EXMP', name: 'Example Corp', date: 'Today', isoDate: today, epsEst: '$1.28', noOfEsts: '12', time: 'time-after-hours', fiscalQuarterEnding: 'Sep/2026', source: 'Nasdaq earnings calendar' },
      { symbol: 'WAIT', name: 'Waiting Industries', date: 'Today', isoDate: today, epsEst: '$0.40', noOfEsts: '5', time: 'time-pre-market', source: 'Nasdaq earnings calendar' }] });
    if (url.pathname === '/api/stock-desk/earnings/EXMP/room') return route.fulfill({ json: { symbol: 'EXMP', date: today, company: 'Example Corp', consensus: 1.28, release: found, transcript: null, earlier: [] } });
    if (url.pathname === '/api/stock-desk/earnings/WAIT/room') return route.fulfill({ json: { symbol: 'WAIT', date: today, company: 'Waiting Industries', consensus: 0.4, release: { state: 'waiting', checkedAt: new Date().toISOString(), note: 'No results 8-K yet.' }, transcript: null, earlier: [] } });
    if (url.pathname === '/api/alco/market/workspace-memory') snapshots.push(route.request().postData() || '');
    if (url.pathname === '/api/stock-desk/earnings/EXMP/transcript') { saves.push(route.request().postDataJSON()); return route.fulfill({ json: { objectId: 'transcript-1', savedAt: new Date().toISOString(), tone: {} } }); }
    return route.fulfill({ status: 200, json: {} });
  });
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/tests/e2e/fixtures/portfolio.html?view=calls');
  const room = page.getByRole('region', { name: 'Earnings calls' });
  const rail = room.getByRole('complementary', { name: "This week's earnings calls" });
  await expect(rail.getByRole('button', { name: /EXMP/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(room.getByRole('heading', { level: 1 })).toContainText('Example Corp');
  // Each day stands under the name of its month (owner, 20 Dec 2026: "Mon 21" did not say which month).
  const month = new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { month: 'long' });
  const days = room.getByRole('group', { name: 'Days with earnings calls' });
  await expect(days.getByRole('heading', { name: month, exact: true })).toBeVisible();
  await expect(days.getByRole('button', { name: new RegExp(`, ${month} \\d+, 2 calls`) })).toHaveAttribute('aria-pressed', 'true');
  // The room keeps its own records; no generic view snapshot is sent and the header does not claim a failed save
  // (native check on nov24v: 'Not saved · Retry').
  await page.getByRole('button', { name: /^Desk tools/ }).click();
  await expect(page.getByText('Each call keeps its own records in Memory.')).toBeVisible();
  await page.keyboard.press('Escape');
  const score = room.getByRole('region', { name: 'Results against consensus' });
  await expect(score).toContainText('Beat by $0.04');
  await expect(score).toContainText('Missed by $0.23');
  await expect(score).toContainText('consensus is usually adjusted');
  await score.getByRole('button', { name: 'The sentence' }).nth(1).click(); // the first is the revenue's
  await expect(score.locator('blockquote')).toContainText('Non-GAAP diluted earnings per share were $1.32.');
  await expect(room.getByRole('link', { name: /Open the webcast/ })).toHaveAttribute('href', 'https://investors.example.com/events');

  // In the desktop app the room listens to this computer's sound by default (the webcast playing here); the share's picture is dropped.
  await expect(room.getByRole('combobox', { name: 'Audio input' })).toHaveValue('computer-sound');
  await room.getByRole('button', { name: 'Transcribe what I hear' }).click();
  await expect(room.getByRole('button', { name: 'Stop' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).callTest.shares)).toBe(1);
  await page.waitForTimeout(1500);
  await room.getByRole('button', { name: 'Stop' }).click();
  const transcript = room.getByRole('region', { name: 'Transcript' });
  await expect(transcript.getByRole('log')).toContainText('raising our full-year guidance');
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({ date: today, company: 'Example Corp', provider: 'Local test speech' });
  await expect(room.getByRole('button', { name: /In Memory/ })).toBeVisible();
  await expect(room.getByRole('region', { name: 'Tone' })).toContainText('More positive words');
  await expect(room.getByRole('region', { name: 'Key lines' })).toContainText('raising our full-year guidance');
  await page.screenshot({ path: info.outputPath('call-room-found.png') });

  await rail.getByRole('button', { name: /WAIT/ }).click();
  await expect(room.getByRole('status').filter({ hasText: 'Waiting for results' })).toBeVisible();
  await expect(score).toContainText('Results appear here within a minute');
  await page.screenshot({ path: info.outputPath('call-room-waiting.png') });
  await page.setViewportSize({ width: 720, height: 900 });
  await page.screenshot({ path: info.outputPath('call-room-narrow.png') });
  expect(snapshots.filter((body) => body.includes('"view":"calls"'))).toEqual([]);
  expect(errors).toEqual([]);
});
