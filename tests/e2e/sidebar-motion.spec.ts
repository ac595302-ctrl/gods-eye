import {test,expect} from '@playwright/test';
// Every button at the foot of the sidebar answers at once, opens with a short motion and leaves with one (owner, 30 Nov 2026).
const panels=[['sidebar-shortcuts','.sidebar-flyout[data-from=below]>*'],['sidebar-investigations','.investigation-workspace'],['sidebar-notifications','.notification-history-panel']] as const;
test.beforeEach(async({page})=>{await page.goto('/dashboard/notepad');await expect(page.getByTestId('sidebar-settings')).toBeVisible();await page.waitForTimeout(3000);});
for(const [button,panel] of panels)test(`${button} opens in the frame of the click and closes smoothly`,async({page})=>{
 // Milliseconds from the click to the panel being in the page, measured inside the page.
 const open=await page.evaluate(([button,panel])=>new Promise<number>(resolve=>{const at=performance.now();const seen=()=>document.querySelector(panel)?resolve(performance.now()-at):requestAnimationFrame(seen);(document.querySelector(`[data-testid="${button}"]`) as HTMLElement).click();seen();}),[button,panel]);
 expect(open).toBeLessThan(120);
 const names=await page.locator(panel).first().evaluate(element=>element.getAnimations().map(item=>(item as CSSAnimation).animationName));expect(names.join()).toMatch(/sidebar-flyout/);
 await page.waitForTimeout(260);
 await page.evaluate(button=>(document.querySelector(`[data-testid="${button}"]`) as HTMLElement).click(),button);
 await expect(page.locator('.sidebar-flyout[data-state=closing]')).toHaveCount(1);
 expect(await page.locator('.sidebar-flyout[data-state=closing]').evaluate(element=>(element as HTMLElement).inert)).toBe(true);
 await expect(page.locator(panel)).toHaveCount(0);
});
test('settings opens at once and its window leaves with a motion',async({page})=>{
 const settings=page.getByTestId('sidebar-settings');await settings.click();const window=page.locator('.window-container[data-window-app=settings]');await expect(window).toBeVisible();
 expect(await window.evaluate(element=>getComputedStyle(element).animationName)).toBe('window-in');
 await page.waitForTimeout(260);await settings.click();await expect(window).toHaveAttribute('data-closing','true');await expect(window).toHaveCount(0);
 await settings.click();await expect(window).toBeVisible();await page.waitForTimeout(260);await window.getByRole('button',{name:/^Close/}).first().click();await expect(window).toHaveCount(0);
});
test('privacy fades over the screen without blurring it',async({page})=>{
 const button=page.getByTestId('sidebar-privacy-blur'),mask=page.locator('.privacy-mask');await expect(mask).toBeHidden();
 await button.click();await expect(button).toHaveAttribute('aria-pressed','true');await expect(mask).toHaveCSS('opacity','1');
 expect(await page.locator('.privacy-blur-active').count()).toBe(0);
 await button.click();await expect(mask).toBeHidden();
});
test('with reduced motion panels appear and leave at once',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});const button=page.getByTestId('sidebar-notifications');await button.click();const panel=page.locator('.notification-history-panel');await expect(panel).toBeVisible();
 expect(await panel.evaluate(element=>element.getAnimations().length)).toBe(0);
 await button.click();await expect(page.locator('.sidebar-flyout')).toHaveCount(0);
});
