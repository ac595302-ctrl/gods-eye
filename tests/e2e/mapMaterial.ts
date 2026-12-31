import { expect, type Page, type Locator } from '@playwright/test';

// Compare browser-resolved colors to the actual sidebar styles, not copied RGBs.
export async function sidebarMaterial(page: Page, className = 'sidebar-glass') {
  return page.evaluate(name => {
    const reference = document.createElement('div');
    reference.className = name;
    reference.style.display = 'none';
    (document.querySelector('.app-performance-shell') || document.body).append(reference);
    const image = getComputedStyle(reference).backgroundImage;
    reference.remove();
    return image;
  }, className);
}

/** A shared surface token as this browser resolves it. */
export async function tokenMaterial(page: Page, token: string) {
  return page.evaluate(name => {
    const reference = document.createElement('div');
    reference.style.cssText = `display:none;background:var(${name})`;
    document.body.append(reference);
    const image = getComputedStyle(reference).backgroundImage;
    reference.remove();
    return image;
  }, token);
}

/** The one solid material of every menu, popover and docked chat (19 Dec 2026): text stays readable over a map. */
export const popoverMaterial = (page: Page) => tokenMaterial(page, '--ge-popover');

export async function expectMaterial(locator: Locator, background: string) {
  await expect(locator).toBeVisible();
  await expect.poll(() => locator.evaluate(element => getComputedStyle(element).backgroundImage)).toBe(background);
}

export async function expectSidebarReflections(page: Page, locator: Locator) {
  const reference = await page.evaluate(() => {
    const element = document.createElement('div');
    element.className = 'sidebar-glass';
    element.style.display = 'none';
    (document.querySelector('.app-performance-shell') || document.body).append(element);
    const read = (pseudo: string) => {
      const style = getComputedStyle(element, pseudo);
      return { content: style.content, background: style.backgroundImage, opacity: style.opacity, pointerEvents: style.pointerEvents };
    };
    const result = { before: read('::before'), after: read('::after') };
    element.remove();
    return result;
  });
  await expect.poll(() => locator.evaluate(element => {
    const read = (pseudo: string) => {
      const style = getComputedStyle(element, pseudo);
      return { content: style.content, background: style.backgroundImage, opacity: style.opacity, pointerEvents: style.pointerEvents };
    };
    return { before: read('::before'), after: read('::after') };
  })).toEqual(reference);
  expect(await locator.evaluate(element => getComputedStyle(element, '::before').borderTopStyle)).toBe('solid');
}
