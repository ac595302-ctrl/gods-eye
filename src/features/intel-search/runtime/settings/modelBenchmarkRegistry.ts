import type { ModelBenchmarkRecord } from '../../../../types/intelRuntime';
export const EXTENDED_INTELLIGENCE_THRESHOLD = 50;
export const BENCHMARK_MAX_AGE_DAYS = 180;


// Scores are intentionally attached to exact model/configuration aliases. A
// family resemblance is never enough to unlock Extended execution.
export const CURATED_MODEL_BENCHMARKS: ModelBenchmarkRecord[] = [];

export function benchmarkIdentity(route: string) {
  return String(route || '').trim().toLowerCase();
}

export function isExtendedModelEligible(record: ModelBenchmarkRecord | null | undefined) {
  const retrievedAt = record?.retrievedAt ? Date.parse(record.retrievedAt) : Number.NaN;
  const ageMs = Date.now() - retrievedAt;
  return Boolean(
    record
    && record.verification === 'verified'
    && Number.isFinite(record.intelligenceScore)
    && Number(record.intelligenceScore) > EXTENDED_INTELLIGENCE_THRESHOLD
    && Number.isFinite(retrievedAt)
    && ageMs >= 0
    && ageMs <= BENCHMARK_MAX_AGE_DAYS * 24 * 60 * 60 * 1_000
  );
}

export function parseBenchmarkImport(input: string): ModelBenchmarkRecord[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : [];
    return records.map(normalizeImportedBenchmark);
  }

  const [headerLine, ...rows] = trimmed.split(/\r?\n/).filter(Boolean);
  const headers = parseCsvLine(headerLine).map((value) => value.trim());
  return rows.map((row) => {
    const values = parseCsvLine(row);
    return normalizeImportedBenchmark(Object.fromEntries(headers.map((header, index) => [header, values[index] || ''])));
  });
}

function parseCsvLine(line: string) {
  const values: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index + 1] === '"' && quoted) {
      current += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      values.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  values.push(current);
  return values;
}

function normalizeImportedBenchmark(value: any): ModelBenchmarkRecord {
  const route = String(value?.route || '').trim();
  const provider = String(value?.provider || route.split(':')[0] || '').trim();
  const model = String(value?.model || route.split(':').slice(1).join(':') || '').trim();
  const rawScore = value?.intelligenceScore ?? value?.score;
  const score = rawScore === '' || rawScore == null ? null : Number(rawScore);
  const verification = ['verified', 'estimated', 'unavailable'].includes(String(value?.verification))
    ? value.verification
    : Number.isFinite(score) ? 'verified' : 'unavailable';
  if (!route || !provider || !model) throw new Error('Every benchmark record requires route, provider, and model.');
  if (score != null && (!Number.isFinite(score) || score < 0 || score > 100)) {
    throw new Error(`Invalid intelligence score for ${route}.`);
  }
  const alias = String(value?.artificialAnalysisAlias || value?.artificial_analysis_alias || '').trim() || null;
  const edition = String(value?.intelligenceIndexEdition || value?.intelligence_index_edition || '').trim() || null;
  const sourceUrl = String(value?.sourceUrl || value?.source_url || '').trim() || null;
  const retrievedAt = String(value?.retrievedAt || value?.retrieved_at || '').trim() || null;
  if (verification === 'verified') {
    if (!alias || !edition || !sourceUrl || !retrievedAt) {
      throw new Error(`Verified benchmark ${route} requires an exact Artificial Analysis alias, index edition, official source URL, and retrieval date.`);
    }
    if (new URL(sourceUrl).hostname !== 'artificialanalysis.ai' && !new URL(sourceUrl).hostname.endsWith('.artificialanalysis.ai')) {
      throw new Error(`Verified benchmark ${route} must cite an official artificialanalysis.ai source.`);
    }
    if (!Number.isFinite(Date.parse(retrievedAt))) throw new Error(`Verified benchmark ${route} has an invalid retrieval date.`);
  }
  return {
    route,
    provider,
    model,
    displayName: String(value?.displayName || value?.display_name || model),
    artificialAnalysisAlias: alias,
    intelligenceIndexEdition: edition,
    intelligenceScore: score,
    sourceUrl,
    retrievedAt,
    verification,
    configLabel: String(value?.configLabel || value?.config_label || '').trim() || null,
    manuallyOverridden: Boolean(value?.manuallyOverridden ?? value?.manually_overridden),
    overrideReason: String(value?.overrideReason || value?.override_reason || '').trim() || null,
    updatedAt: new Date().toISOString(),
  };
}
