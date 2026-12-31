import { expect, test, type Page } from '@playwright/test';

/** Owner, 23 Dec 2026: "You can't create a new chat in Ask Feed, and I'm concerned it applies to all the Ask AI surfaces."
 * On every surface that shares the research panel: the press empties the chat, says so, puts the caret in the question,
 * and the next answer does not bring the old chat back. An empty chat shows a result too. The model is a mock. */
const chat = (turns: unknown[] = []) => ({ id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', title: 'Harbour questions', summary: '', turns, updatedAt: '2026-12-01T12:00:00Z' });
async function mock(page: Page) {
  await page.route('**/api/connectors/research/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    let body: unknown = {};
    if (path.endsWith('/engines')) body = { engineIds: ['codex'], engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low', 'medium'], defaultEffort: 'medium' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
    else if (path.includes('/preferences/')) body = { text: '', enabled: false };
    else if (path.endsWith('/extensions')) body = { engine: 'codex', items: [] };
    else if (path.endsWith('/plugins')) body = { servers: [], tools: [] };
    else if (path.endsWith('/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'completed', runId: 'fixture', state: 'completed', answer: 'The harbour opened at six.' }) + '\n' });
    else if (path.endsWith('/conversations')) body = method === 'GET' ? { projects: [], conversations: [chat()] } : chat();
    else if (path.includes('/conversations/')) body = chat();
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
}
const surfaces: Array<{ name: string; panel: string; open(page: Page): Promise<void> }> = [
  { name: 'Ask Feed', panel: '#global-feed-research', async open(page) { await page.goto('/dashboard/global-feed'); await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click(); } },
  { name: 'Intel Search', panel: '#intel-search-research', async open(page) { await page.goto('/dashboard/intel-search'); } },
  { name: 'Neural Map', panel: '#neural-map-research', async open(page) { await page.goto('/tests/e2e/fixtures/feed-research.html?neural'); } },
  { name: 'Ask Map', panel: '#world-map-research', async open(page) { await page.goto('/tests/e2e/fixtures/ask-map-answer.html'); await page.getByRole('button', { name: 'Ask Map', exact: true }).click(); } },
];
for (const surface of surfaces) test(`New chat works in ${surface.name}`, async ({ page }, info) => {
  await mock(page); await page.setViewportSize({ width: 1440, height: 900 }); await surface.open(page);
  const panel = page.locator(surface.panel), question = panel.getByRole('textbox', { name: 'Research question' }), turns = panel.locator('.research-turn'), note = panel.locator('.research-new-chat-note');
  const newChat = page.getByRole('button', { name: 'New chat', exact: true }).first(), ask = async (words: string) => { await question.fill(words); await panel.getByRole('button', { name: 'Run research' }).click(); await expect(turns.last()).toContainText('The harbour opened at six.'); };
  await expect(question).toBeVisible({ timeout: 20_000 });
  // An empty chat: the press still has a result.
  await newChat.click(); await expect(note).toHaveText('New chat. Write your question below.'); await expect(question).toBeFocused();
  // The line stands above the start page, never on it.
  const below = await note.evaluate(node => { const next = node.nextElementSibling as HTMLElement | null, first = next?.querySelector('button,h3,p') || next; return first ? first.getBoundingClientRect().top - node.getBoundingClientRect().bottom : 99; }); expect(below).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(260); await page.screenshot({ path: info.outputPath(`new-chat-empty-${surface.name.replace(' ', '-')}.png`) });
  await ask('When did the harbour open?'); await expect(turns).toHaveCount(1); await expect(note).toHaveCount(0);
  await newChat.click(); await expect(turns).toHaveCount(0); await expect(note).toContainText('New chat.'); await expect(question).toBeFocused(); await expect(question).toHaveValue('');
  // The next answer stands alone: the chat before does not return.
  await ask('And when does it close?'); await page.waitForTimeout(300); await expect(turns).toHaveCount(1);
});
