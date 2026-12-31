/** Minimal provenance that must survive a light card, cache or map projection. An AI
 * assessment of a real article does not make the article itself model-generated. */
export interface NewsOrigin {
  privateSourceType?: 'email' | 'twitter' | 'other';
  modelGenerated?: boolean;
  synthetic?: boolean;
}

export function newsOrigin(...values: unknown[]): NewsOrigin {
  const flags: NewsOrigin = {};
  for (const value of values) {
    if (!value || typeof value !== 'object') continue;
    const row = value as Record<string, unknown>;
    const kinds = [row.sourceType, row.provider, row.privateSourceType,
      ...(Array.isArray(row.privateSourceKinds) ? row.privateSourceKinds : [])].map(kind => String(kind ?? '').toLowerCase());
    if (row.gmailMessageId || row.gmailThreadId || kinds.some(kind => kind === 'email' || kind === 'gmail')) flags.privateSourceType = 'email';
    else if ((row.x && typeof row.x === 'object') || kinds.some(kind => kind === 'twitter' || kind === 'x')) flags.privateSourceType ??= 'twitter';
    else if (row.privateSourceType || (Array.isArray(row.privateSourceKinds) && row.privateSourceKinds.length)) flags.privateSourceType ??= 'other';
    if (row.generatedBy === 'model' || row.epistemicStatus === 'model_generated' || row.modelGenerated) flags.modelGenerated = true;
    if (row.synthetic === true || row.fixture === true) flags.synthetic = true;
  }
  return flags;
}
