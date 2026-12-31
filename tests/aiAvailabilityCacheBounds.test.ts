import assert from 'node:assert/strict';
import {
  getAIAvailabilityCacheStatsForTests,
  hasServerAIProvider,
  invalidateAIAvailabilityCache,
  markServerAIProviderUnavailable,
  MAX_PROVIDER_COOLDOWNS,
  MAX_PROVIDER_STATUS_BYTES,
  MAX_PROVIDER_STATUS_ENTRIES,
} from '../src/platform/ai/runtime/aiAvailability';

const originalFetch = globalThis.fetch;
try {
  invalidateAIAvailabilityCache();
  for (let index = 0; index < MAX_PROVIDER_COOLDOWNS + 20; index += 1) {
    markServerAIProviderUnavailable(`provider-${index}`, { reason: 'x'.repeat(1_000) });
  }
  assert.ok(getAIAvailabilityCacheStatsForTests().cooldownEntries <= MAX_PROVIDER_COOLDOWNS);

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/config/keys')) {
      return new Response(JSON.stringify({
        keys: [
          { key: 'OPENAI_API_KEY', configured: true, aliases: [] },
          ...Array.from({ length: MAX_PROVIDER_STATUS_ENTRIES + 30 }, (_, index) => ({
            key: `PROVIDER_${index}_${'k'.repeat(200)}`,
            configured: true,
            aliases: Array.from({ length: 20 }, () => 'a'.repeat(200)),
          })),
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      providers: [
        { provider: 'openai', configured: true, available: true },
        ...Array.from({ length: MAX_PROVIDER_STATUS_ENTRIES + 30 }, (_, index) => ({
          provider: `provider-${index}`,
          configured: true,
          available: true,
        })),
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  assert.equal(await hasServerAIProvider('openai'), true);
  const stats = getAIAvailabilityCacheStatsForTests();
  assert.ok(stats.configEntries <= MAX_PROVIDER_STATUS_ENTRIES);
  assert.ok(stats.healthEntries <= MAX_PROVIDER_STATUS_ENTRIES);
  assert.ok(stats.configBytes <= MAX_PROVIDER_STATUS_BYTES);
  assert.ok(stats.healthBytes <= MAX_PROVIDER_STATUS_BYTES);
} finally {
  globalThis.fetch = originalFetch;
  invalidateAIAvailabilityCache();
}

console.log('AI availability cache bounds passed.');
