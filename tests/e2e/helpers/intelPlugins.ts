import { expect, type Page } from '@playwright/test';

// Synthetic app-server results only. No model, sign-in, external calls or saved account.
export async function mockIntelPlugins(page: Page) {
  const state = { enabled: false, selected: [] as string[], catalogs: 0, reads: 0, writes: 0, fail: false };
  const items = [
    { id: 'connector_desk', name: 'Market data and filings', readTools: 3, readActions: ['Search filings', 'Get public market data'] },
    { id: 'connector_library', name: 'Research library', readTools: 1 },
    { id: 'connector_papers', name: 'Institute for Public Policy and Regional Economics', readTools: 12 },
    { id: 'connector_canva', name: 'Canva', readTools: 2, readActions: ['Find existing Canva designs by keyword', 'Read text from an existing Canva design'] },
    { id: 'connector_openai_video_tool', name: 'Video Understanding', readTools: 1, readActions: ['Inspect the visible and audible content of a compatible video'] },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: 'connector_archive_' + index, name: 'Archive ' + (index + 1), readTools: 5
    })),
  ];
  await page.route('**/api/connectors/research/engines/codex/plugin-access**', route => {
    const list = new URL(route.request().url()).searchParams.has('catalog');
    if (route.request().method() === 'POST') {
      state.writes++;
      const change = route.request().postDataJSON();
      state.enabled = change.enabled;
      if (state.enabled) {
        expect(change.ticket).toBe('synthetic-ticket');
        state.selected = change.selected;
      } else expect(change).toEqual({ enabled: false });
    } else if (list) {
      state.catalogs++;
      if (state.fail) return route.fulfill({ status: 409, json: { error: 'Sign in to Codex in Engines.' } });
    } else state.reads++;
    return route.fulfill({ json: { enabled: state.enabled, count: state.enabled ? state.selected.length : 0,
      ...(list ? { ticket: 'synthetic-ticket', selected: state.selected, items } : {}) } });
  });
  return state;
}

export async function exerciseIntelPlugins(page: Page, state: Awaited<ReturnType<typeof mockIntelPlugins>>, output: string) {
  const group = page.getByRole('group', { name: 'Codex plugin access' });
  const control = group.getByRole('switch');
  await expect(group.getByRole('status')).toHaveText('Off');
  expect(state.catalogs).toBe(0);
  await expect(group).toContainText('without asking again');
  await expect(group).toContainText('search terms, links or file IDs');
  await control.focus();
  await page.keyboard.press('Space');
  await expect(control).toBeChecked();
  await expect(control).toBeFocused();
  expect(state.selected).toEqual([]);
  const desk = group.getByRole('checkbox', { name: /Market data/ });
  await expect(group.getByRole('checkbox', { name: /Canva/ })).toContainText('Read text from an existing Canva design');
  await expect(group.getByRole('checkbox', { name: /Video Understanding/ })).toContainText('visible and audible content');
  await desk.click();
  await expect(desk).toBeChecked();
  await expect(group.getByRole('status')).toHaveText('On · 1 selected');
  expect(state.selected).toEqual(['connector_desk']);
  expect(state.catalogs).toBe(1);
  expect(await group.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(desk).toBeFocused();
  await expect(control).toBeInViewport({ ratio: .99 });
  await page.screenshot({path:output,animations:'disabled'});
  const last = group.getByRole('checkbox').last();
  await last.focus();
  await expect(last).toBeInViewport({ratio:.9});
  await expect(last).toBeFocused();
  await control.click();
  await expect(control).not.toBeChecked();
  await group.getByRole('button', { name: 'Select plugins' }).click();
  await group.getByRole('checkbox', { name: /Research library/ }).click();
  await expect(group.getByRole('status')).toHaveText('On · 1 selected');
  expect(state.selected).toEqual(['connector_library']);
  await expect(desk).not.toBeChecked();
  await control.click();
  await expect(group.getByRole('status')).toHaveText('Off');
  state.fail = true;
  await control.click();
  await expect(group.getByRole('alert')).toContainText('Sign in to Codex');
  state.fail = false;
  await group.getByRole('button', { name: 'Retry' }).click();
  await expect(desk).toBeVisible();
  await expect(control).not.toBeChecked();
  expect(state.enabled).toBe(false);
}
