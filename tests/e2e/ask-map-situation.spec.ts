import { expect, test } from '@playwright/test';

test('Add situation waits for Send, stays out of drafts and expires after one turn', async ({ page }, info) => {
  const savedAt = '2026-12-14T18:00:00.000Z';
  const scene = {
    id: '93324dc1-7c0b-4dd3-884c-c3715a45203d', version: 2, name: 'Harbour', savedAt,
    camera: null, layers: {}, cameras: [],
    watch: { createdAt: savedAt, question: 'Has the channel opened?', words: ['breakwater'],
      area: { north: 1, south: -1, west: 2, east: 4 }, verified: [] },
  };
  const pin = { objectId: 'wmobj_' + 'b'.repeat(24), sourceId: 'wm_app_data_world-map-views_' + scene.id, version: 'a'.repeat(64) };
  const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Map research', workspace: 'World Map' };
  const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Map chat', summary: '', turns: [], updatedAt: savedAt };
  await page.addInitScript(scene => {
    localStorage.setItem('world-map-scenes-v1', JSON.stringify([scene]));
    localStorage.setItem('world-map-views-memory-v2', JSON.stringify([scene.id]));
    localStorage.setItem('world-map-active-situation-v1', JSON.stringify({ id: scene.id, focus: true }));
  }, scene);
  const captures: { situation?: unknown }[] = [], requests: unknown[] = [];
  let withdraw = false;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown = { tools: [], servers: [], items: [], text: '', enabled: false };
    if (path.endsWith('/world-memory/objects')) body = { objects: withdraw ? [] : [{
      id: pin.objectId, displayLabel: 'Situation · Harbour', metadata: { originSourceId: pin.sourceId, payloadNamespace: 'saved-file-' + pin.version },
    }] };
    else if (path.endsWith('/source-data')) body = { content: { data: { schema: 'gods-eye.world-map-view.v1', scene } } };
    else if (path.endsWith('/engines')) body = {
      engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture model', efforts: ['low'], defaultEffort: 'low' }] }],
      scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
    };
    else if (path.endsWith('/conversations')) body = route.request().method() === 'GET' ? { projects: [project], conversations: [chat] } : chat;
    else if (path.includes('/conversations/')) body = chat;
    else if (path.endsWith('/map/context')) {
      captures.push(route.request().postDataJSON());
      body = { id: 'e8a0500b-adbc-48af-8e3c-d8e1a207bde1' };
    } else if (path.endsWith('/feed/run')) {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ contentType: 'application/x-ndjson',
        body: JSON.stringify({ type: 'completed', runId: 'fixture', state: 'completed', answer: 'Fixture answer ' + requests.length }) + '\n' });
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/tests/e2e/fixtures/feed-research.html?map&situation-privacy');
  const opener = page.getByRole('button', { name: 'Ask Map', exact: true });
  await opener.click();
  const panel = page.locator('#world-map-research');
  await expect(panel.getByRole('button', { name: 'Model and reasoning picker' })).toContainText('Fixture model');
  const question = panel.getByRole('textbox', { name: 'Research question' });
  const add = panel.getByRole('button', { name: /Add situation.*Harbour/ });
  const remove = panel.getByRole('button', { name: /Remove situation.*Harbour/ });
  const send = panel.getByRole('button', { name: 'Run research' });
  await expect(add).toBeVisible();
  await question.fill('Read this map');
  await add.focus();
  await add.press('Enter');
  await expect(remove).toBeFocused();
  await expect(question).toHaveValue('Read this map');
  await remove.click();
  await add.click();
  await panel.getByRole('button', { name: 'Back to map', exact: true }).click();
  await opener.click();
  await expect(add).toBeVisible();
  await question.fill('Read this map');
  await add.click();
  await expect(remove).toBeVisible();
  expect(captures).toHaveLength(0);
  expect(requests).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('ask-map-situation.png') });
  await send.click();
  await expect(panel.locator('.research-assistant-message').first()).toContainText('Fixture answer 1');
  expect(captures[0].situation).toEqual(pin);
  expect(JSON.stringify(captures)).not.toMatch(/Harbour|breakwater|channel opened/);
  await expect(add).toBeVisible();
  await question.fill('Read the weather');
  await send.click();
  await expect(panel.locator('.research-assistant-message').last()).toContainText('Fixture answer 2');
  expect(captures[1]).not.toHaveProperty('situation');
  for (const capture of captures) {
    expect(capture).toMatchObject({
      mapTime: '2026-09-29T12:00:01.000Z',
      points: [{ id: 'storm', layerId: 'newsBreaking' }, { id: 'publicTrafficCams:east', layerId: 'trafficFlorida511', source: 'Florida 511' }],
      layers: [{ id: 'newsBreaking', loaded: 1 }, { id: 'trafficFlorida511', loaded: 1 }, { id: 'publicTrafficCams', loaded: 0 }],
    });
    expect(JSON.stringify(capture)).not.toMatch(/omitted/i);
  }
  expect(JSON.stringify(requests)).not.toMatch(/Harbour|breakwater|channel opened|wm_app_data|wmobj_/);
  await add.click();
  withdraw = true;
  await question.fill('Recheck this map');
  await send.click();
  await expect(add).toBeEnabled();
  await expect(panel).toContainText(/situation changed or is unavailable/);
  expect(captures).toHaveLength(2);
  expect(requests).toHaveLength(2);
});
