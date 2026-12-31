import { test, expect } from '@playwright/test';

// B4: the identity review queue in Unified Files › People. Synthetic fixture; mocked Memory routes.
test('possible duplicates explain each pair and support Merge, Undo and Keep separate', async ({ page }, info) => {
  await page.setViewportSize({ width: 1100, height: 1000 });
  const base = { updatedAt: '2026-11-21T10:00:00Z', aliases: [], identifiers: {}, metadata: { sourceApp: 'global-feed' }, epistemicClass: 'raw_observation', reviewStatus: 'unreviewed', sensitivity: 'public' };
  const objects = [
    { ...base, id: 'org-a', kind: 'entity', subtype: 'organization', displayLabel: 'Northwind Holdings', description: 'Synthetic organization.' },
    { ...base, id: 'org-b', kind: 'entity', subtype: 'organization', displayLabel: 'Northwind Holdings plc', description: 'Synthetic organization.' },
    { ...base, id: 'person-a', kind: 'entity', subtype: 'person', displayLabel: 'John Smith', description: 'Synthetic mayor.' },
  ];
  const candidate = (id: string, left: typeof objects[number], right: typeof objects[number], method: string, features: Record<string, unknown>, score: number) => ({
    id, leftObjectId: left.id, rightObjectId: right.id, leftLabel: left.displayLabel, rightLabel: right.displayLabel, leftType: left.subtype, rightType: right.subtype,
    blockingMethod: method, features, candidateScore: score, scoreModelVersion: 'deterministic-blocking-v1', status: 'review', calibratedProbability: false, createdAt: base.updatedAt, updatedAt: base.updatedAt,
  });
  const candidates = [
    candidate('cand-strong', objects[0], objects[1], 'strong_identifier', { sharedIdentifiers: ['wikidata:Q900001'], compatibleType: true }, 0.99),
    candidate('cand-namesake', objects[2], { ...objects[2], id: 'person-b' }, 'exact_normalized_name_and_type', { exactNormalizedName: true, compatibleType: true }, 0.62),
  ];
  const calls: string[] = [];
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (url.pathname === '/api/world-memory/identity-candidates/objects') return route.fulfill({ json: { candidates: [{ ...candidate('obj:org-c|org-d', { ...objects[0], id: 'org-c', displayLabel: 'Harbor Freight, Inc.' }, { ...objects[0], id: 'org-d', displayLabel: 'Harbor Freight' }, 'object_name_variant', { normalizedVariant: true, compatibleType: true }, 0.66), scoreModelVersion: 'object-blocking-v1' }] } });
    if (url.pathname === '/api/world-memory/identity/keep-separate') { calls.push('keep-separate:' + route.request().postDataJSON().leftId); return route.fulfill({ json: { ok: true } }); }
    if (url.pathname === '/api/world-memory/identity-candidates') return route.fulfill({ json: { candidates, total: candidates.length, hasNext: false, nextCursor: null } });
    if (url.pathname === '/api/world-memory/identity-candidates/cand-strong/merge') { calls.push('merge'); return route.fulfill({ json: { object: objects[0], report: { mergeId: 'wmmerge-1', candidateId: 'cand-strong' }, candidate: { id: 'cand-strong', status: 'merged', updatedAt: base.updatedAt } } }); }
    if (url.pathname === '/api/world-memory/merges/wmmerge-1/reverse') { calls.push('reverse'); return route.fulfill({ json: { mergeId: 'wmmerge-1', reversed: true } }); }
    if (url.pathname === '/api/world-memory/identity-candidates/cand-namesake' && method === 'PATCH') { calls.push('reject:' + route.request().postDataJSON().status); return route.fulfill({ json: { candidate: { id: 'cand-namesake', status: 'rejected', updatedAt: base.updatedAt } } }); }
    if (url.pathname === '/api/world-memory/library/reconcile') return route.fulfill({ json: { objects: [], hasMore: false } });
    if (url.pathname === '/api/world-memory/objects') return route.fulfill({ json: { objects, hasMore: false } });
    if (url.pathname === '/api/world-memory/objects/by-ids') return route.fulfill({ json: { objects: objects.filter((row) => url.searchParams.get('ids')?.split(',').includes(row.id)) } });
    if (url.pathname.includes('/world-memory/records/')) { const object = objects.find((row) => url.pathname.endsWith(row.id)) || objects[0]; return route.fulfill({ json: { object, sources: [], chunks: [], relations: [], neighbours: [], sourceHasMore: false, chunkHasMore: false, relationHasMore: false, selectedSource: null, analysis: null, sourceFile: null } }); }
    return route.fulfill({ json: {} });
  });
  await page.goto('/tests/e2e/fixtures/unified-library.html');
  await expect(page.getByRole('heading', { name: 'Northwind Holdings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'People & organizations', exact: true }).click();
  await page.getByText('Possible duplicates', { exact: true }).click();
  const queue = page.getByRole('region', { name: 'Possible duplicates' });
  await expect(queue).toBeVisible();
  const strong = queue.getByRole('listitem').filter({ hasText: 'Northwind Holdings plc' }).first();
  await expect(strong).toContainText('Strong match');
  await expect(strong).toContainText('Same wikidata identifier (Q900001)');
  const namesake = queue.getByRole('listitem').filter({ hasText: 'John Smith' }).first();
  await expect(namesake).toContainText('Weak match');
  await expect(namesake).toContainText('Different people often share a name');
  await expect(queue).not.toContainText('%');
  await page.screenshot({ path: info.outputPath('synthetic-identity-review-queue.png') });

  await strong.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(strong).toContainText('You can undo this');
  expect(calls).toEqual([]);
  await strong.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(strong).toContainText('Merged into “Northwind Holdings”.');
  await strong.getByRole('button', { name: 'Undo' }).click();
  await expect(strong).toContainText('Merge undone');
  await namesake.getByRole('button', { name: 'Keep separate' }).click();
  await expect(namesake).toContainText('Kept separate. This is remembered.');
  expect(calls).toEqual(['merge', 'reverse', 'reject:rejected']);
  const variant = queue.getByRole('listitem').filter({ hasText: 'Harbor Freight, Inc.' }).first();
  await expect(variant).toContainText('Same name apart from case, accents, punctuation or a legal suffix');
  await variant.getByRole('button', { name: 'Keep separate' }).click();
  await expect(variant).toContainText('Kept separate. This is remembered.');
  expect(calls).toEqual(['merge', 'reverse', 'reject:rejected', 'keep-separate:org-c']);
  await page.screenshot({ path: info.outputPath('synthetic-identity-review-decisions.png') });
});
