import { expect, test } from '@playwright/test';
import { MAX_ADD_ENTITY_TEXT_BYTES } from '../../src/features/unified-memory/ui/add-entity/addEntityInput';

test('Add Entity bounds text imports, honors the server envelope, and remains retryable', async ({ page }) => {
  let jsonBodyLimitBytes = 64 * 1024;
  let aiCalls = 0;
  await page.route('**/api/config/upload-limits', (route) => route.fulfill({
    json: { jsonBodyLimitBytes, parseDocumentMaxBytes: 8_000_000 },
  }));
  await page.route('**/api/config/keys', (route) => route.fulfill({
    json: { keys: [{ key: 'GEMINI_API_KEY', configured: true }] },
  }));
  await page.route('**/api/ai/status', (route) => route.fulfill({
    json: { providers: [{ provider: 'gemini', configured: true, available: true }] },
  }));
  await page.route('**/api/ai/generate', (route) => {
    aiCalls += 1;
    const text = JSON.stringify({
      entities: [{ id: 'fixture-1', name: 'Acme', type: 'organization', description: 'Fixture organization.' }],
      connections: [],
    });
    return route.fulfill({ json: { text, candidates: [{ content: { parts: [{ text }] } }] } });
  });

  await page.goto('/dashboard/add-entity');
  await expect(page.getByRole('tab', { name: 'From text' })).toBeVisible();
  const fileInput = page.locator('input[type="file"]').first();

  await fileInput.setInputFiles({
    name: 'binary.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from([0, 1, 2, 3]),
  });
  await expect(page.getByRole('alert')).toContainText('accepts TXT, Markdown, CSV, TSV, JSON, or log text files');

  await fileInput.setInputFiles({
    name: 'oversized.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(MAX_ADD_ENTITY_TEXT_BYTES + 1, 65),
  });
  await expect(page.getByRole('alert')).toContainText('remaining 2 MB Add Entity text limit');

  await fileInput.setInputFiles({
    name: 'evidence.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Acme met Jane in Austin.'),
  });
  const input = page.getByTestId('add-entity-natural-text');
  await expect(input).toHaveValue(/\[File: evidence\.txt\]\nAcme met Jane in Austin\./);

  await input.fill('x'.repeat(52 * 1024));
  await page.getByTestId('add-entity-parse-btn').click();
  await expect(page.getByRole('alert')).toContainText('exceeds the active server request limit');
  expect(aiCalls).toBe(0);

  jsonBodyLimitBytes = 12 * 1024 * 1024;
  await input.fill('Acme met Jane in Austin.');
  await page.getByTestId('add-entity-parse-btn').click();
  await expect(page.getByRole('heading', { name: '1 record found' })).toBeVisible();
  await expect(page.getByText('Fixture organization.')).toBeVisible();
  expect(aiCalls).toBe(1);

  // A link is typed in the window itself: a browser prompt does not exist in the desktop app.
  await page.getByTestId('add-entity-discard-btn').click();
  await page.getByRole('button', { name: 'Add a link' }).click();
  await page.getByLabel('Link to add').fill('https://example.com/report');
  await page.getByLabel('Link to add').press('Enter');
  await expect(input).toHaveValue('Acme met Jane in Austin.\n\n[Link: https://example.com/report]\n');
});
