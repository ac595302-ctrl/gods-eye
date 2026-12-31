import { test, expect } from '@playwright/test';

// Owner, 6 Dec 2026: the window opener "is not intuitive for new users to be the icon in both expanded and collapsed view.
// It must look gorgeous, be clear what it does, take up little space, and ideally be built into the sidebar/feature
// buttons". The whole row goes to the feature; Open in window is a labelled action built into the row.

test('expanded rows show an Open in window bead on hover; the row itself goes to the feature', async ({ page }, info) => {
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated navigation qualification; no account/provider read' } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  const neural = page.getByRole('link', { name: 'Neural Map', exact: true });
  const bead = page.getByRole('button', { name: 'Open Neural Map in Window', exact: true });
  await expect(bead).toHaveCSS('opacity', '0');

  // The icon belongs to the row: pressing it navigates, it does not open a window.
  const box = (await neural.boundingBox())!;
  await neural.click({ position: { x: 28, y: box.height / 2 } });
  await expect(page).toHaveURL(/\/dashboard\/neural-map$/);
  await expect(page.getByRole('button', { name: 'Close Neural Map', exact: true })).toHaveCount(0);

  await neural.hover();
  await expect(bead).toHaveCSS('opacity', '1');
  // The window mark (WindowGlyph): the feature's window sits in the app's frame until the bead is pointed at, then lifts out.
  const sheet = bead.locator('.ge-window-glyph-sheet');
  await expect.poll(() => sheet.evaluate(element => getComputedStyle(element).transform)).toBe('matrix(1, 0, 0, 1, -2.5, 2.5)');
  await bead.hover();
  await expect.poll(() => sheet.evaluate(element => getComputedStyle(element).transform)).toBe('matrix(1, 0, 0, 1, 0, 0)');
  const pill = bead.locator('.sidebar-window-bead-pill');
  await expect(pill).toHaveText('Open in window');
  await expect.poll(() => pill.evaluate(element => getComputedStyle(element).clipPath)).toBe('inset(0px round 11px)');
  await expect(neural.locator('.sidebar-nav-name')).toHaveCSS('opacity', '0');
  await page.screenshot({ path: info.outputPath('sidebar-expanded-open-in-window.png'), clip: { x: 0, y: 0, width: 260, height: 260 } });

  await bead.click();
  await expect(page.getByRole('button', { name: 'Close Neural Map', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/neural-map$/);
  // An open window keeps its bead, which now closes it.
  await page.mouse.move(700, 450);
  const close = page.getByRole('button', { name: 'Close Neural Map in Window', exact: true });
  await expect(close).toHaveCSS('opacity', '1');
  // Out in a window: the mark shows the window out; pointing at the bead slides it back in (Close window).
  await expect(close.locator('.ge-window-glyph')).toHaveAttribute('data-out', 'true');
  await page.waitForTimeout(350);
  await page.screenshot({ path: info.outputPath('sidebar-expanded-window-open.png'), clip: { x: 0, y: 0, width: 260, height: 260 } });
  // The window's title bar moves it to its own OS window with the same mark.
  const popOut = page.getByRole('button', { name: /^Open .* in its own window$/ });
  await popOut.hover();
  await expect.poll(() => popOut.locator('.ge-window-glyph-sheet').evaluate(element => getComputedStyle(element).transform)).toBe('matrix(1, 0, 0, 1, 0, 0)');
  const bar = (await popOut.boundingBox())!;
  await page.screenshot({ path: info.outputPath('window-title-bar-pop-out.png'), clip: { x: Math.max(0, bar.x - 320), y: Math.max(0, bar.y - 14), width: 360, height: 56 } });
  await close.hover();
  await expect.poll(() => close.locator('.ge-window-glyph-sheet').evaluate(element => getComputedStyle(element).transform)).toBe('matrix(1, 0, 0, 1, -2.5, 2.5)');
  await page.waitForTimeout(350);
  await page.screenshot({ path: info.outputPath('sidebar-expanded-close-window.png'), clip: { x: 0, y: 0, width: 260, height: 260 } });
  await close.click();
  await expect(page.getByRole('button', { name: 'Close Neural Map', exact: true })).toHaveCount(0);

  // Keyboard: the row link, then its bead.
  await page.getByRole('link', { name: 'Global Feed', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Open Global Feed in Window', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Open Global Feed in Window', exact: true })).toHaveCSS('opacity', '1');
});

test('the collapsed rail shows the name with Open in window beside the row, by pointer and by keyboard', async ({ page }, info) => {
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated navigation qualification; no account/provider read' } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Collapse Sidebar', exact: true }).click();
  await expect(page.locator('aside.sidebar-glass')).toHaveCSS('width', '76px');
  const neural = page.getByRole('link', { name: 'Neural Map', exact: true });
  await expect(page.locator('.sidebar-rail-label')).toHaveCount(0);
  await expect(neural).not.toHaveAttribute('title');

  // The icon is the row: pressing it goes to the feature.
  await neural.click();
  await expect(page).toHaveURL(/\/dashboard\/neural-map$/);
  await expect(page.getByRole('button', { name: 'Close Neural Map', exact: true })).toHaveCount(0);

  await neural.hover();
  const label = page.locator('.sidebar-rail-label');
  await expect(label).toBeVisible();
  await expect(label.getByRole('button', { name: 'Neural Map', exact: true })).toBeVisible();
  const open = label.getByRole('button', { name: 'Open Neural Map in Window', exact: true });
  await expect(open).toContainText('Open in window');
  await expect(open.locator('.ge-window-glyph')).toHaveCount(1);
  // Beside the row, centred on it.
  const [row, beside] = [(await neural.boundingBox())!, (await label.boundingBox())!];
  expect(beside.x).toBeGreaterThan(row.x + row.width);
  expect(Math.abs(beside.y + beside.height / 2 - (row.y + row.height / 2))).toBeLessThan(2);
  await page.waitForTimeout(250);
  await page.screenshot({ path: info.outputPath('sidebar-collapsed-rail-label.png'), clip: { x: 0, y: 0, width: 360, height: 260 } });

  // The pointer can travel onto the label; the row stays lit.
  await open.hover();
  await expect(page.locator('.sidebar-nav-row[data-rail-label]')).toHaveCount(1);
  await open.click();
  await expect(page.getByRole('button', { name: 'Close Neural Map', exact: true })).toBeVisible();
  await expect(label.getByRole('button', { name: 'Close Neural Map in Window', exact: true })).toContainText('Close window');
  await label.getByRole('button', { name: 'Close Neural Map in Window', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Close Neural Map', exact: true })).toHaveCount(0);

  // Pointing at another row moves the label there; leaving the rail hides it.
  await page.getByRole('link', { name: 'World Map', exact: true }).hover();
  await expect(label.getByRole('button', { name: 'World Map', exact: true })).toBeVisible();
  await page.mouse.move(800, 500);
  await expect(label).toHaveCount(0);

  // Keyboard: from a focused row the right arrow reaches Open in window; Escape returns to the row.
  const feed = page.getByRole('link', { name: 'Global Feed', exact: true });
  await feed.focus();
  await page.keyboard.press('ArrowRight');
  const feedWindow = label.getByRole('button', { name: 'Open Global Feed in Window', exact: true });
  await expect(feedWindow).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(feed).toBeFocused();
  await expect(label).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(feedWindow).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close Global Feed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close Global Feed', exact: true }).click();
  await feed.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dashboard\/global-feed$/);
});
