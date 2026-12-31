import { expect, type Locator, type Page } from '@playwright/test';

/** The bar of Intel Search (23 Dec 2026): the chats and a new chat, three places, the search, one menu for the rest, the evidence.
 * `scope` is the page, or one window of it. */
type Scope = Page | Locator;

const bar = (scope: Scope) => scope.locator('.intel-search-toolbar');
export const intelPlace = (scope: Scope, name: 'Chat' | 'Evidence' | 'Tasks' | 'Workflow') => name === 'Evidence' ? bar(scope).getByRole('button', { name: /^Evidence(,|$)/ })
  : scope.getByRole('navigation', { name: 'Intel workspace' }).getByRole('button', { name, exact: true });
/** The name of the open chat; a new chat has none. */
export const intelName = (scope: Scope) => bar(scope).getByRole('heading');
export const intelNewChat = (scope: Scope) => bar(scope).getByRole('button', { name: 'New chat', exact: true });
/** The chats beside the conversation, opened when they are closed. */
export async function intelChats(scope: Scope) {
  const trigger = bar(scope).getByRole('button', { name: 'Chats', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const chats = scope.getByRole('complementary', { name: 'Saved chats', exact: true }); await expect(chats).toBeVisible(); return chats;
}

/** One step of the Workflow page, by its name. */
export const intelStep = (scope: Scope, name: string | RegExp) => scope.getByRole('list', { name: 'Steps of the research' }).getByRole('button', { name: typeof name === 'string' ? new RegExp(`^Step \\d+: ${name}$`) : name });
/** Opens a step where it stands; one that is open stays open. */
export const openIntelStep = async (scope: Scope, name: string) => { const step = intelStep(scope, name); if (await step.getAttribute('aria-expanded') !== 'true') await step.click(); await expect(step).toHaveAttribute('aria-expanded', 'true'); };
/** The team of experts, opened where it stands. */
export const intelExperts = async (scope: Scope) => { const team = scope.getByRole('button', { name: /^Experts: \d+ experts$/ }); if (await team.getAttribute('aria-expanded') !== 'true') await team.click(); await expect(team).toHaveAttribute('aria-expanded', 'true'); };
/** A ready plan, by the list on the left or by the menu of a narrow page. */
export async function intelPlan(scope: Scope, name: string) {
  const line = scope.getByRole('radio', { name, exact: true }), menu = scope.getByRole('button', { name: /^Plan/ });
  await expect(line.or(menu).first()).toBeVisible();
  if (await line.count()) return line.click();
  await menu.click(); await scope.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click();
}
export const intelMoreButton = (scope: Scope) => scope.locator('.intel-search-toolbar').getByRole('button', { name: 'More', exact: true });
/** The menu for the rest, opened when it is closed. */
export async function intelMore(scope: Scope) {
  const trigger = intelMoreButton(scope);
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const menu = scope.getByRole('menu', { name: 'More for this investigation' });
  await expect(menu).toBeVisible();
  return menu;
}
export async function closeIntelMore(scope: Scope) { await intelMoreButton(scope).press('Escape'); await expect(intelMoreButton(scope)).toHaveAttribute('aria-expanded', 'false'); }
export const deepThink = (menu: Locator) => menu.getByRole('menuitemcheckbox', { name: /^Deep Think(, \d+ experts)?$/ });
/** Turns Deep Think on or off in the menu, checks it, and closes the menu. */
export async function setDeepThink(scope: Scope, on: boolean) {
  const control = deepThink(await intelMore(scope));
  if (await control.getAttribute('aria-checked') !== String(on)) await control.click();
  await expect(control).toHaveAttribute('aria-checked', String(on));
  await closeIntelMore(scope);
}

/** The search stands in the bar once it is opened. */
export async function intelSearchField(scope: Scope) {
  const field = scope.getByLabel('Search investigation context');
  if (!await field.isVisible()) await scope.locator('.intel-search-toolbar').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(field).toBeVisible();
  return field;
}
