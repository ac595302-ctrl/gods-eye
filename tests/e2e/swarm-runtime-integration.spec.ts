import { expect, test, type APIRequestContext } from '@playwright/test';
import { cloneSwarmPreset } from '../../src/constants/swarmPresets';

type StoredVersion = {
  id: string;
  manifestId: string;
  manifestHash: string;
  manifest: any;
};

async function jsonBody(response: Awaited<ReturnType<APIRequestContext['get']>>) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Expected JSON from ${response.url()}, received: ${text.slice(0, 500)}`);
  }
}

async function getJsonWithRetry(request: APIRequestContext, path: string, timeout = 10_000) {
  let payload: any = null;
  let lastFailure = '';
  await expect.poll(async () => {
    try {
      const response = await request.get(path);
      if (!response.ok()) {
        lastFailure = `${response.status()} ${await response.text()}`;
        return false;
      }
      payload = await jsonBody(response);
      return true;
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
      return false;
    }
  }, {
    timeout,
    message: `Backend GET ${path} did not become healthy. Last failure: ${lastFailure}`,
  }).toBe(true);
  return payload;
}

// The second test here used the former workflow runtime of the server (/api/workflows), retired on 22 Dec 2026.
test.describe('Saved swarms', () => {
  test('Intel Search uses the rebuilt gateway while saved swarms remain available', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/dashboard/intel-search');

    await expect(page.locator('[data-module-state="foundation"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Workflow', exact: true })).toBeVisible(); // was 'Runtime canvas' (31 Oct)
    await expect(page.getByRole('button', { name: 'Selected Swarm workflow' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Swarm Designer' })).toHaveCount(0);

    const workflowName = `E2E Swarm Integration ${Date.now()}`;
    const manifest = cloneSwarmPreset('swarm-preset-standard');
    manifest.id = `e2e-swarm-${Date.now()}`;
    manifest.name = workflowName;
    manifest.presetKind = 'custom';
    manifest.sourcePresetId = 'swarm-preset-standard';
    const saveResponse = await page.request.post('/api/intel/swarms', {
      data: { manifest, expectedLatestVersionId: null, createdBy: 'Playwright' },
    });
    expect(saveResponse.status(), await saveResponse.text()).toBe(201);
    const saved = await saveResponse.json();
    const persistedVersion = saved.version as StoredVersion;
    expect(persistedVersion.manifest.name).toBe(workflowName);

    const stored = await getJsonWithRetry(page.request, `/api/intel/swarms/${encodeURIComponent(persistedVersion.manifestId)}`);
    expect(stored.latestVersion.id).toBe(persistedVersion.id);
    expect(stored.latestVersion.manifestHash).toBe(persistedVersion.manifestHash);
    expect(stored.latestVersion.manifest.name).toBe(workflowName);
  });
});
