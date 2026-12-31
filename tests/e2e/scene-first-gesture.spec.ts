import {test,expect} from '@playwright/test';
import {existsSync} from 'node:fs';
test('the first pointer gesture reaches a fully acknowledged scene',async({page})=>{
  test.skip(!existsSync('output/ask-ai-repair/native/neural.json'),'Explicit native replay unavailable; no model call.');
  let computations=0;page.on('request',request=>{if(request.url().endsWith('artifact-frame.html'))computations++;});
  await page.goto('/tests/e2e/fixtures/native-expanded.html');
  await expect(page.locator('.ask-scene-canvas')).toHaveAttribute('data-built','true');
  const frame=page.frameLocator('iframe[title="Model-authored interactive scene"]');
  await frame.locator('body').evaluate(body=>{
    for(const type of ['pointerdown','pointerup','click'])body.addEventListener(type,event=>{
      const target=event.target as Element;body.dataset.gestures=(body.dataset.gestures||'')+type+':'+target.tagName+':'+target.closest('[data-scene-event]')?.getAttribute('data-scene-value')+';';
    },true);
  });
  // Native programs may use the exact supplied ID or the existing namespaced
  // event value. Qualify the same record and one visible accessible control.
  const before=computations;const pilot=frame.locator(':is(button,[role="button"])[data-scene-value="pilot"]:visible,:is(button,[role="button"])[data-scene-value="node:pilot"]:visible');await expect(pilot).toHaveCount(1);
  await pilot.click();
  try{await expect(pilot).toHaveAttribute('aria-pressed','true');}
  catch(failure){console.log('FIRST GESTURE',await frame.locator('body').getAttribute('data-gestures'),'computations',before,computations,'busy',await page.locator('iframe[title="Model-authored interactive scene"]').getAttribute('aria-busy'));throw failure;}
  expect(computations).toBeGreaterThan(before);
});
