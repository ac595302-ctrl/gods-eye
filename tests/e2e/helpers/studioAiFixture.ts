import type { Page, Route } from '@playwright/test';
import type { ResearchEngine } from '../../../src/shared/externalResearch';
import { proposeWithModel } from '../../../src/platform/studio-ai/server/studioAiModel';
import type { StudioDataSource } from '../../../src/platform/studio-ai/server/studioContext';
import { createDatasetView, type DatasetViewColumn } from '../../../src/platform/datasets/shared/datasetView';

/**
 * AI Assist in browser checks: the model is a scripted stand-in (no model runs), but its answer goes through the same
 * checks the server uses (proposeWithModel), so the preview shows exactly what a real answer of this form would.
 * Each answer uses only figures that the check's own request gives, as a real model is told to.
 */
export const STUDIO_AI_REQUESTS = {
  sheet: 'Make a table of port calls: Rotterdam 12, Singapore 9, with a total row',
  document: 'Write a short summary: calls at Rotterdam rose to 12 in the week to 5 December',
  deck: 'Make a figures slide: Rotterdam 12 calls, Singapore 9 calls',
  report: 'Add a short summary section',
} as const;
type Target = keyof typeof STUDIO_AI_REQUESTS;

const ANSWERS: Record<Target, unknown> = {
  sheet: {
    summary: 'Adds a table of port calls with a total row.',
    changes: [{
      sheet: 'Sheet1',
      cells: {
        A1: { v: 'Port' }, B1: { v: 'Calls' },
        A2: { v: 'Rotterdam' }, B2: { v: 12 },
        A3: { v: 'Singapore' }, B3: { v: 9 },
        A4: { v: 'Total' }, B4: { f: 'SUM(B2:B3)' },
      },
    }],
  },
  document: {
    summary: 'Adds a summary and a short follow-up section.',
    changes: [
      { kind: 'section', heading: 'Summary', body: 'Calls at Rotterdam rose to 12 in the week to 5 December.' },
      { kind: 'section', heading: 'To check', body: 'Compare the figure with the port\'s own weekly notice.' },
    ],
  },
  deck: {
    summary: 'Adds one slide with the two figures.',
    changes: [{ layout: 'metrics', title: 'Port calls this week', metrics: [{ label: 'Rotterdam', value: '12', delta: 'calls' }, { label: 'Singapore', value: '9', delta: 'calls' }] }],
  },
  report: {
    summary: 'Adds a summary section.',
    changes: [{ kind: 'section', heading: 'Summary', body: 'Calls rose through the autumn.' }],
  },
};

// ---------- a synthetic live dataset (no real data) ----------

export const FIXTURE_DATASET_ID = 'ds_0f3c2a1b-7d4e-4a5b-9c6d-1e2f3a4b5c6d';
const FIXTURE_COLUMNS: DatasetViewColumn[] = [
  { id: 'c-month', name: 'Month', type: 'date', role: 'time' },
  { id: 'c-port', name: 'Port', type: 'text', role: 'category' },
  { id: 'c-calls', name: 'Calls', type: 'number', role: 'measure' },
];
const FIXTURE_ROWS = [
  { key: 'r1', values: { 'c-month': '2026-09-01', 'c-port': 'Rotterdam', 'c-calls': 38 } },
  { key: 'r2', values: { 'c-month': '2026-10-01', 'c-port': 'Rotterdam', 'c-calls': 41 } },
  { key: 'r3', values: { 'c-month': '2026-11-01', 'c-port': 'Rotterdam', 'c-calls': 47 } },
  { key: 'r4', values: { 'c-month': '2026-12-01', 'c-port': 'Rotterdam', 'c-calls': 53 } },
];
function fixtureView(spec: Parameters<typeof createDatasetView>[0]) {
  const view = createDatasetView(spec, FIXTURE_COLUMNS);
  view.add(FIXTURE_ROWS);
  return { ...view.result(), datasetId: FIXTURE_DATASET_ID, name: 'Port calls (synthetic)', revision: 3, latestRevision: 3, total: FIXTURE_ROWS.length, complete: true, acceptedAt: '2026-12-02T10:00:00.000Z', status: 'active' };
}
const fixtureData: StudioDataSource = {
  refusal: () => null,
  resolve: ref => ref === FIXTURE_DATASET_ID ? ref : undefined,
  view: async (_datasetId, spec) => fixtureView(spec),
  catalog: () => [{ id: FIXTURE_DATASET_ID, name: 'Port calls (synthetic)', columns: FIXTURE_COLUMNS.map(column => ({ name: column.name, type: column.type })) }],
};

/** Serves the synthetic dataset's views to live tables and charts in this page. */
export async function serveFixtureDataset(page: Page) {
  await page.route(`**/api/datasets/${FIXTURE_DATASET_ID}/view?**`, async route => {
    const spec = JSON.parse(new URL(route.request().url()).searchParams.get('spec') || '{}');
    await route.fulfill({ json: { view: fixtureView(spec) } });
  });
}

export type StudioAiScript = { answers?: Partial<Record<Target, unknown>>; sent?: Array<Record<string, unknown>> };

async function answer(route: Route, script: StudioAiScript) {
  const body = route.request().postDataJSON() as { target: Target; prompt: string; document: unknown; also?: Array<{ kind: Target; document: unknown }>; index?: Array<{ kind: Target; title: string; outline: string[] }>; model: string; effort?: string };
  script.sent?.push(body);
  const engine = { id: 'codex', run: async () => JSON.stringify(script.answers?.[body.target] ?? ANSWERS[body.target]) } as unknown as ResearchEngine;
  try {
    const proposal = await proposeWithModel(engine, {
      target: body.target, instruction: body.prompt, document: body.document as never,
      also: body.also as never, index: body.index, model: body.model, effort: body.effort,
    }, fixtureData, new AbortController().signal);
    await route.fulfill({ json: { proposal, model: body.model, effort: body.effort } });
  } catch (problem) {
    const failure = problem as Error & { status?: number };
    await route.fulfill({ status: failure.status ?? 400, json: { error: failure.message } });
  }
}

/** Answers Preview requests in this page with the scripted model. Register it after any catch-all route. */
export async function scriptStudioAi(page: Page, script: StudioAiScript = {}) {
  await page.route('**/api/studio-ai/propose', route => answer(route, script));
}

/** Writes the request for this editor and asks for a preview, as a person does. */
export async function previewStudioAi(page: Page, target: Target, request: string = STUDIO_AI_REQUESTS[target]) {
  await page.getByLabel('What to change').fill(request);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
}
