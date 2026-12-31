import { expect, test } from '@playwright/test';

// A camera on the map joins an investigation as the place it looks at, with its picture (owner, 30 Nov 2026). Synthetic camera.
test('a camera is added to an investigation from its card', async ({ page }, info) => {
  const calls: any[] = [];
  await page.route('**/api/investigations**', route => {
    if (route.request().method() === 'POST') { const body = route.request().postDataJSON(); calls.push(body); return route.fulfill({ status: 201, json: { id: 'wmobj_fixture', name: body.name, brief: '', status: 'open', count: 1, kinds: { place: 1 }, updatedAt: new Date().toISOString(), revision: 1, items: [] } }); }
    return route.fulfill({ json: { investigations: [] } });
  });
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.goto('/tests/e2e/fixtures/kept-cards.html');
  await page.getByRole('button', { name: 'Select camera 1' }).click();
  const card = page.getByRole('region', { name: 'Camera: Synthetic camera 1' });
  await expect(card).toBeVisible();
  const keep = card.getByRole('button', { name: 'Add to investigation' });
  await keep.click();
  const menu = page.getByRole('dialog', { name: 'Add to investigation' });
  await menu.getByLabel('New investigation name').fill('Harbor cameras');
  await page.screenshot({ path: info.outputPath('camera-investigation.png') });
  await menu.getByRole('button', { name: 'Create' }).click();
  await expect(card.getByRole('button', { name: 'Added to Harbor cameras' })).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(calls[0].name).toBe('Harbor cameras');
  expect(calls[0].items[0]).toMatchObject({ kind: 'place', title: 'Synthetic camera 1', lng: -74, from: 'World Map' });
  // The action stands at the end of the line and leaves the facts readable.
  const [line, button] = [await card.locator('.camera-facts').boundingBox(), await card.locator('.camera-keep').boundingBox()];
  expect(button!.x + button!.width).toBeLessThanOrEqual(line!.x + line!.width + 1);
  expect(button!.height).toBeLessThanOrEqual(28);
});
