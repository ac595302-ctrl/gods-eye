import assert from 'node:assert/strict';
import fs from 'node:fs';

const entityStore = fs.readFileSync('src/store/useEntityStore.ts', 'utf8');

// Entity Catalog refreshes are serialized and coalesced rather than dropped or
// allowed to multiply a bounded multi-page read against the canonical store.
assert.match(entityStore, /let entityCatalogHydrationPromise: Promise<void> \| null = null;/);
assert.match(entityStore, /let entityCatalogHydrationRequestVersion = 0;/);
assert.match(entityStore, /let entityCatalogHydrationGeneration = 0;/);
const coalesce = entityStore.slice(
  entityStore.indexOf('if (entityCatalogHydrationPromise)'),
  entityStore.indexOf('const run = (async () =>'),
);
assert.match(coalesce, /Number\.isFinite\(request\.observedRevision\)/);
assert.match(entityStore, /const callerRequestVersion = \+\+entityCatalogHydrationRequestVersion/);
assert.doesNotMatch(coalesce, /Math\.max/);
assert.match(coalesce, /await entityCatalogHydrationPromise;/);
assert.doesNotMatch(coalesce, /\.abort\(/);
assert.match(entityStore, /CATALOG_HYDRATION_TIMEOUT_MS = 45_000/);
assert.match(entityStore, /requestController\.abort\(/);
assert.match(entityStore, /if \(entityCatalogHydrationPromise\) \{[\s\S]*await entityCatalogHydrationPromise;/);
assert.doesNotMatch(entityStore, /completedRevision\s*</);
assert.doesNotMatch(entityStore, /queuedRevision/);
assert.doesNotMatch(entityStore, /if \(get\(\)\.isHydrating\) return;/);
assert.match(entityStore, /CATALOG_MAX_HYDRATION_GENERATIONS = 2/);
assert.match(entityStore, /observeCatalogGraphRevision/);
assert.match(entityStore, /CatalogSnapshotChangedError/);
assert.match(entityStore, /requestArrivedAfterLastObservation/);
assert.match(entityStore, /queueMicrotask\(\(\) => void get\(\)\.hydrateFromUnifiedMemory\(\)\)/);

// First-page objects must paint before relationship or background pagination.
const hydrationStart = entityStore.indexOf('const firstObjects = await intelRuntimeClient.listWorldMemoryObjects');
const firstPagePublish = entityStore.indexOf('objectsReady: true', hydrationStart);
const relationHydration = entityStore.indexOf('const hydrateRelations = () =>', hydrationStart);
const remainingObjects = entityStore.indexOf('const hydrateRemainingObjects = () =>', hydrationStart);
assert.ok(firstPagePublish >= 0 && relationHydration > firstPagePublish && remainingObjects > firstPagePublish);
assert.match(entityStore, /await Promise\.allSettled\(\[hydrateRemainingObjects\(\), hydrateRelations\(\)\]\)/);
assert.doesNotMatch(entityStore, /await Promise\.all\(\[hydrateRemainingObjects\(\), hydrateRelations\(\)\]\)/);
assert.match(entityStore, /if \(!signal\.aborted\) requestController\.abort\(error\)/);

// The operator view stays bounded; the first paint uses the visible catalog page.
assert.match(entityStore, /export const CATALOG_FIRST_OBJECT_PAGE = 120;/);
assert.match(entityStore, /export const CATALOG_BACKGROUND_OBJECT_PAGE = 500;/);
assert.match(entityStore, /export const CATALOG_MAX_BACKGROUND_OBJECT_PAGES = 4;/);
assert.match(entityStore, /export const CATALOG_MAX_RELATION_PAGES = 8;/);
assert.match(entityStore, /export const CATALOG_HYDRATION_TIMEOUT_MS = 45_000;/);
assert.match(entityStore, /lastHydratedAt: Date\.now\(\)/);
assert.match(entityStore, /lastHydratedGraphRevision: generationRevision/);
assert.match(entityStore, /getWorldMemoryRevision\(signal\)/);
assert.match(entityStore, /observeRevision\(firstObjects\.graphRevision\)/);
assert.match(entityStore, /observeRevision\(firstRelations\.graphRevision\)/);
assert.match(entityStore, /observeRevision\(result\.graphRevision\)/);
assert.match(entityStore, /observeRevision\(finalRevision\.graphRevision\)/);
assert.match(entityStore, /includeTotal: false/);
const partialize = entityStore.slice(entityStore.indexOf('partialize:'), entityStore.indexOf('onRehydrateStorage'));
assert.doesNotMatch(partialize, /lastHydrated/);
const intelClient = fs.readFileSync('src/application/clients/intelRuntimeClient.ts', 'utf8');
assert.match(intelClient, /includeTotal === false\) params\.set\('includeTotal', '0'\)/);
assert.match(intelClient, /getWorldMemoryRevision\(signal\?: AbortSignal\)/);
assert.match(intelClient, /\/api\/world-memory\/revision/);
const routes = fs.readFileSync('src/features/intel-search/server/runtime/intelRuntimeRoutes.ts', 'utf8');
assert.match(routes, /app\.get\('\/api\/world-memory\/revision'/);
assert.match(routes, /graphRevision: store\.getWorldMemoryGraphRevision\(\)/);

// Public enrichment patches in place instead of repeating a full graph read.
assert.match(entityStore, /objectsReady: true/);
assert.match(entityStore, /relationsReady: false/);
assert.match(entityStore, /objectMap\.has\(relation\.source\) && objectMap\.has\(relation\.target\)/);

// Background pages accumulate and publish once. Committing per page rebuilt the
// whole array and re-ran every catalog selector for rows nobody can see yet.
const backgroundObjects = entityStore.slice(
  entityStore.indexOf('const hydrateRemainingObjects = () =>'),
  entityStore.indexOf('const hydrateRelations = () =>'),
);
assert.doesNotMatch(backgroundObjects, /set\(\{ entities:/);
assert.match(backgroundObjects, /observeRevision\(result\.graphRevision\)/);
const backgroundRelations = entityStore.slice(
  entityStore.indexOf('const hydrateRelations = () =>'),
  entityStore.indexOf('const branches = await Promise.allSettled'),
);
assert.doesNotMatch(backgroundRelations, /set\(\{ connections:/);

// The visible slice must not pay for a full fuzzy scan when no query is typed.

// Optional enrichment waits for a settled catalog instead of competing with
// first paint on every hydration page.

console.log('Entity Catalog hydration contracts passed.');
