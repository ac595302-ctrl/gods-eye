import { expect, test } from "@playwright/test";

// Owner report (11 Nov): with a large map, a node focused, then Unlock, the map went blank.
// Real force renderer (1,200 records): a camera move while locked must keep OrbitControls'
// target on the look-at point, so unlocking (and the frames after it) does not swing the view.
for (const nodes of [1200, 5000]) test(`unlocking after a locked camera move keeps the view (${nodes} records)`, async ({ page }, info) => {
  await page.goto(`/tests/e2e/fixtures/neural-renderer.html?nodes=${nodes}`);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length), { timeout: 25000 }).toBe(1);
  const engine = (script: string) => page.evaluate(script);
  // The operator panned: the orbit target is off-centre.
  await engine(`neuralFixtureEngine.current.cameraPosition({x:1500,y:-800,z:900},{x:1500,y:-800,z:0},0)`);
  await page.getByRole('button', { name: 'Lock Neural Map navigation', exact: true }).click();
  await expect.poll(() => engine(`neuralFixtureEngine.current.controls().enabled`)).toBe(false);
  // Locked: a Story focus or restored pose moves the camera to look at the origin.
  await engine(`neuralFixtureEngine.current.cameraPosition({x:0,y:0,z:300},{x:0,y:0,z:0},0)`);
  const target = await engine(`(()=>{const t=neuralFixtureEngine.current.controls().target;return [t.x,t.y,t.z].map(Math.round)})()`);
  expect(target, 'the orbit target follows the locked move').toEqual([0, 0, 0]);
  await page.getByRole('button', { name: 'Unlock Neural Map navigation', exact: true }).click();
  await expect.poll(() => engine(`neuralFixtureEngine.current.controls().enabled`)).toBe(true);
  await page.waitForTimeout(800); // damping frames run controls.update()
  const view = await engine(`(()=>{const c=neuralFixtureEngine.current.camera();const p=c.position;const q=c.quaternion;
    const d={x:-2*(q.w*q.y+q.x*q.z),y:2*(q.w*q.x-q.y*q.z),z:-1+2*(q.x*q.x+q.y*q.y)};return {p:[p.x,p.y,p.z].map(Math.round),d:[d.x,d.y,d.z].map(v=>Math.round(v*100)/100+0)}})()`) as any;
  expect(view.p, 'the camera did not move').toEqual([0, 0, 300]);
  expect(view.d, 'it still looks at the records it was locked on').toEqual([0, 0, -1]);
  await page.screenshot({ path: info.outputPath(`synthetic-unlock-${nodes}.png`) });
});
