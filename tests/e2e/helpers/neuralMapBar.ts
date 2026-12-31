import { expect, type Locator, type Page } from '@playwright/test';

/** Neural Map's one-row bar (18 Dec 2026): what changes how the map is drawn is in the View panel, and Build rests as
 * one line until it is touched. `host` is the page, or one floating window. */
type Host = Page | Locator;

export const loadMap = (host: Host) => host.getByRole('button', { name: /^(Load|Reload) map$/ });

/** Opens the View panel, runs one step in it and closes it again. */
export async function inView<T>(host: Host, step: (panel: Locator) => Promise<T>): Promise<T> {
  const trigger = host.getByRole('button', { name: 'View', exact: true }), panel = host.getByRole('dialog', { name: 'Map view', exact: true });
  if (!await panel.isVisible()) await trigger.click();
  await expect(panel).toBeVisible();
  const result = await step(panel);
  if (await panel.isVisible()) { await trigger.press('Escape'); await expect(panel).toBeHidden(); }
  return result;
}
export const toggleView = (host: Host, name: string) => inView(host, panel => panel.getByRole('button', { name, exact: true }).click());
export const expectView = (host: Host, name: string, on: boolean) => inView(host, panel => expect(panel.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', String(on)));
export const setNodeLimit = (host: Host, value: string) => inView(host, async panel => { await panel.getByLabel('Neural Map node load limit').selectOption(value); });
export const expectNodeLimit = (host: Host, value: string) => inView(host, panel => expect(panel.getByLabel('Neural Map node load limit')).toHaveValue(value));
export const clearMap = (host: Host) => inView(host, panel => panel.getByRole('button', { name: 'Clear graph', exact: true }).click());
export const showWorkspaceView = (host: Host, view: 'flows' | 'catalog') => inView(host, panel => panel.getByRole('button', { name: view === 'flows' ? 'Data flows' : 'Library as a page', exact: true }).click());

/** Runs one action of the Map tools menu. */
export async function mapTool(page: Page, name: RegExp) {
  await page.getByRole('button', { name: 'Map tools', exact: true }).click();
  await page.getByRole('menuitem', { name }).click();
}

/** Opens Build from its resting line, as a person does: a press in the message box. */
export async function openBuild(host: Host) {
  const build = host.getByRole('region', { name: 'Build', exact: true });
  if (await build.getAttribute('data-line') !== null) await build.getByRole('textbox', { name: 'What should the nodes build?' }).click();
  return build;
}
