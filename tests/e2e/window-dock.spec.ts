import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated dock qualification; no account or provider access' } }));
  await page.goto('/dashboard');
});

test('legacy minimized titles restore the same windows, preserve context and hide private tooltips', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const readerId = await page.evaluate(async () => {
    const { useAppStore } = await import(/* @vite-ignore */ String('/src/store/useAppStore.ts'));
    const store = useAppStore.getState();
    const reader = store.openWindow('reader', 'SECURE READER PROTOCOL', { title: 'Synthetic retained source', contentSnippet: 'Synthetic source preview retained through minimize and restore.', link: 'https://fixture.invalid/dock-source' });
    // An already-open window can still carry its earlier runtime title.
    store.updateWindow(reader, { title: 'SECURE READER PROTOCOL' });
    store.minimizeWindow(reader);
    const settings = store.openWindow('settings', 'Settings');
    store.minimizeWindow(settings);
    const external = store.openWindow('flash-wire', 'FlashWire');
    store.minimizeWindow(external);
    return reader;
  });
  const dock = page.getByRole('navigation', { name: 'Minimized windows' });
  await expect(dock.getByRole('button', { name: 'Restore Article Reader', exact: true })).toBeVisible();
  await expect(dock.getByRole('button', { name: 'Restore Settings', exact: true })).toBeVisible();
  await expect(dock.getByRole('button', { name: 'Restore External Apps', exact: true })).toBeVisible();
  const readerButton = dock.getByRole('button', { name: 'Restore Article Reader', exact: true });
  expect(await readerButton.locator('.window-dock-label').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('current-window-dock.png') });
  await readerButton.click();
  await expect(page.getByRole('dialog', { name: 'Article Reader', exact: true })).toBeVisible();
  const retained = await page.evaluate(async id => {
    const { useAppStore } = await import(/* @vite-ignore */ String('/src/store/useAppStore.ts'));
    const state = useAppStore.getState(), window = state.windows.find(item => item.id === id)!;
    return { id: window.id, title: window.data.title, source: window.data.link, minimized: window.isMinimized, active: state.activeWindowId };
  }, readerId);
  expect(retained).toEqual({ id: readerId, title: 'Synthetic retained source', source: 'https://fixture.invalid/dock-source', minimized: false, active: readerId });
  await page.getByRole('button', { name: 'Minimize Article Reader', exact: true }).click();
  await page.getByTestId('sidebar-privacy-blur').click();
  const privateButtons = dock.getByRole('button', { name: 'Restore hidden window', exact: true });
  await expect(privateButtons).toHaveCount(3);
  expect(await privateButtons.evaluateAll(buttons => buttons.every(button => button.getAttribute('title') === 'Restore hidden window' && button.textContent?.trim() === 'Hidden Window'))).toBe(true);
  await privateButtons.first().click();
  await expect(privateButtons).toHaveCount(2);
  await page.getByTestId('sidebar-privacy-blur').click();
  await expect(page.getByRole('dialog', { name: 'Article Reader', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Minimize Article Reader', exact: true }).click();
  await dock.getByRole('button', { name: 'Restore Settings', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible();
});

test('many tabs remain reachable at narrow widths and custom titles stay intact', async ({ page }, info) => {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.evaluate(async () => {
    const { useAppStore } = await import(/* @vite-ignore */ String('/src/store/useAppStore.ts'));
    const { VALID_LAUNCH_APP_IDS } = await import(/* @vite-ignore */ String('/src/constants/windowAppIds.ts'));
    const { currentFeatureLabel } = await import(/* @vite-ignore */ String('/src/platform/featureCompatibility.ts'));
    const store = useAppStore.getState();
    for (const type of VALID_LAUNCH_APP_IDS) {
      if (type === 'dossier') continue;
      const id = store.openWindow(type, currentFeatureLabel(type));
      store.minimizeWindow(id);
    }
    const note = store.openWindow('notepad', 'October research | retained custom title with a long description');
    store.minimizeWindow(note);
  });
  const dock = page.getByRole('navigation', { name: 'Minimized windows' });
  await expect(dock).toBeVisible();
  const bounds = (await dock.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(420);
  const tabs = dock.locator('.window-dock-scroll');
  expect(await tabs.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  // Right of the sidebar, with a fade on the side that has more; a mouse wheel reaches the other tabs.
  const rail = (await page.locator('.sidebar-shell').boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(rail.x + rail.width);
  await expect(tabs).toHaveAttribute('data-more-after', '');
  await tabs.hover();
  await page.mouse.wheel(0, 400);
  await expect(tabs).toHaveAttribute('data-more-before', '');
  const last = dock.getByRole('button', { name: 'Restore October research | retained custom title with a long description', exact: true });
  await last.focus();
  await expect(last).toBeInViewport();
  await expect(last).toHaveAttribute('title', 'Restore October research | retained custom title with a long description');
  await page.screenshot({ path: info.outputPath('narrow-scrollable-window-dock.png') });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'October research | retained custom title with a long description', exact: true })).toBeVisible();
});

test('a running view keeps its exact mounted content while parked and retires once idle', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 960});
  const id = await page.evaluate(async () => {
    const {useAppStore} = await import(/* @vite-ignore */ String('/src/store/useAppStore.ts'));
    return useAppStore.getState().openWindow('notepad','Notepad');
  });
  const dialog = page.locator('[data-window-app="notepad"][role="dialog"]');
  const rail = dialog.locator('.notepad-rail');
  await expect(rail).toBeVisible();
  const content = await rail.elementHandle();
  const work = await page.evaluateHandle(async windowId => {
    const {startRunningWork} = await import(/* @vite-ignore */ String('/src/platform/sessions/runningWork.ts'));
    return startRunningWork({feature:'notepad',label:'Local draft',life:'host',host:{kind:'window',windowId,feature:'notepad'}});
  }, id);
  const minimize = dialog.getByRole('button',{name:'Minimize Notepad',exact:true});
  const dock = page.getByRole('navigation',{name:'Minimized windows'});
  await minimize.click();
  await expect(dialog).toBeHidden();
  await expect(dialog).toHaveAttribute('inert','');
  expect(await content.evaluate(element => element.isConnected)).toBe(true);
  await dock.getByRole('button',{name:'Restore Notepad',exact:true}).click();
  await expect(rail).toBeVisible();
  expect(await rail.evaluate((element, previous) => element === previous, content)).toBe(true);
  await minimize.click();
  await work.evaluate(end => end());
  await expect(dialog).toHaveCount(0);
  await expect(dock.getByRole('button',{name:'Restore Notepad',exact:true})).toBeVisible();
});
