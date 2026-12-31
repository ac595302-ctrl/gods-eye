import { test, expect } from '@playwright/test';
import { openBuild } from './helpers/neuralMapBar';

test('Neural Map multi-construct scene composes independent constructs, supports transform undo/redo, saves v3 to Unified Memory, and reopens after reload', async ({
  page,
}) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1540, height: 960 });

  let modelCalls = 0;
  await page.route('**/api/connectors/research/node-scene', (route) => {
    modelCalls++;
    return route.abort();
  });
  await page.route('**/api/connectors/research/engines**', (route) =>
    route.fulfill({ json: { engines: [], scope: {} } }),
  );

  await page.goto('/dashboard/neural-map');
  const studio = page.getByRole('region', { name: 'Build', exact: true });
  const engine = page.getByTestId('node-engine');
  await expect(studio.getByLabel('What should the nodes build?')).toBeVisible({ timeout: 40000 });await openBuild(page);

  // 1. Compose two independent constructs (Rubber duck + Suspension bridge). An empty map has no scene toolbar
  // (Codex 5fcc17b2 removed it so it cannot clip narrow hosts), so the first construct comes from the Examples library.
  await studio.getByRole('button', { name: /Examples & saved constructs/ }).click();
  await studio.getByRole('button', { name: /Rubber duck/ }).click();
  const outliner = studio.getByTestId('scene-composer-outliner');
  await expect(outliner.getByRole('button', { name: /Scene parts · 1 construct/ })).toBeVisible({ timeout: 20000 });
  await outliner.getByRole('button', { name: /Scene parts/ }).click();
  const scenePanel = outliner.getByRole('region', { name: 'Scene constructs and node editing' });
  await expect(scenePanel).toBeVisible();

  await scenePanel.getByRole('button', { name: /Add Bridge construct/ }).click();
  await expect(outliner.getByRole('button', { name: /Scene parts · 2 constructs/ })).toBeVisible({ timeout: 20000 });
  await expect(engine).toBeVisible({ timeout: 25000 });

  // 2. Transform active construct (Suspension bridge) and verify Undo / Redo.
  const transformGroup = scenePanel.getByRole('group', { name: 'Active construct transform' });
  await expect(transformGroup).toContainText('Move Suspension bridge');
  await transformGroup.getByRole('button', { name: 'X +1', exact: true }).click();
  await expect(scenePanel).toContainText('offset [4.2, 0, 0]');

  await outliner.getByRole('button', { name: 'Undo scene edit' }).click();
  await expect(scenePanel).toContainText('offset [3.2, 0, 0]');

  await outliner.getByRole('button', { name: 'Redo scene edit' }).click();
  await expect(scenePanel).toContainText('offset [4.2, 0, 0]');

  // 3. Verify Analysis pane receives the shared Build scene summary.
  await page.getByRole('button', { name: /Analysis/i }).first().click();
  // What the analysis reads stands behind its sources button.
  await page.getByRole('button', { name: 'Sources picker' }).click();
  await expect(page.getByTestId('analysis-build-scene-summary')).toContainText('2 constructs');
  await page.getByRole('button', { name: 'Sources picker' }).click();

  // 4. Save composed multi-construct scene (v3) to Unified Memory, reload, and verify reopen & Unified Files detail.
  const saveBtn = studio.getByRole('button', { name: 'Save to Unified Memory', exact: true });
  await expect(saveBtn).toBeEnabled();
  await saveBtn.click();
  await expect(studio.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({
    timeout: 45000,
  });

  await page.reload();
  await expect(outliner.getByRole('button', { name: /Scene parts · 2 constructs/ })).toBeVisible({ timeout: 40000 });

  await page.goto('/dashboard/files');
  const library = page.getByTestId('canonical-library');
  await page.getByLabel('Search your library').fill('Rubber duck + 1 construct');
  await library.getByRole('button', { name: /Node construct.*Rubber duck \+ 1 construct/ }).click({ timeout: 25000 });
  const details = library.getByRole('region', { name: 'Saved construct' });
  await expect(details).toContainText('2 independent constructs');
  await expect(details).toContainText('Rubber duck + Suspension bridge');

  expect(modelCalls).toBe(0);
});


test('canonical map group coordinates restore on keyboard undo and group removal',async({page})=>{
 await page.setViewportSize({width:1440,height:950});
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{engines:[],scope:{}}}));
 await page.route('**/api/world-memory/handoff',route=>route.fulfill({
  json:{items:route.request().postDataJSON().records},
 }));
 await page.goto('/tests/e2e/fixtures/neural-audit.html?record-presentation');
 const coordinates=page.getByTestId('record-presentation-position');
 await expect(coordinates).toHaveText('10,20,30');
 const outliner=page.getByTestId('scene-composer-outliner');
 await outliner.getByRole('button',{name:/Scene parts/}).click();
 await outliner.getByRole('textbox',{name:'Record construct name'}).fill('Fixture group');
 await outliner.getByRole('button',{name:'Group map records',exact:true}).click();
 const move=outliner.getByRole('button',{name:'X +1',exact:true});
 await move.click();
 await expect(coordinates).toHaveText('11,20,30');
 await move.press('Control+z');
 await expect(coordinates).toHaveText('10,20,30');
 await outliner.getByRole('button',{name:'Redo scene edit'}).click();
 await expect(coordinates).toHaveText('11,20,30');
 await outliner.getByRole('button',{name:'Remove Fixture group'}).click();
 await expect(coordinates).toHaveText('10,20,30');
 await outliner.getByRole('button',{name:'Undo scene edit'}).click();
 await expect(coordinates).toHaveText('11,20,30');
});
