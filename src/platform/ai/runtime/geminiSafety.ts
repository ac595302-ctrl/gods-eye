const GEMINI_HIGHEST_THINKING_CONFIG = {
  thinkingLevel: 'HIGH',
  // THINK-001: without includeThoughts, Gemini reasons internally but never emits
  // part.thought === true, so the UI thinking channel stays empty.
  includeThoughts: true,
} as const;

export function withGeminiNativeSafety<TConfig extends Record<string, any>>(config: TConfig = {} as TConfig): TConfig {
  const {
    safetySettings: _ignoredLegacySafetySettings,
    maxOutputTokens: _ignoredOutputBudget,
    thinkingConfig,
    ...rest
  } = config;

  const {
    thinkingBudget: _ignoredThinkingBudget,
    ...thinkingRest
  } = thinkingConfig && typeof thinkingConfig === 'object' ? thinkingConfig : {};

  return {
    ...rest,
    thinkingConfig: {
      ...thinkingRest,
      ...GEMINI_HIGHEST_THINKING_CONFIG,
    },
  } as unknown as TConfig;
}

/**
 * Bounded-latency Gemini configuration for interactive summaries. Deep Think
 * continues to use `withGeminiNativeSafety`; Reader and quick graph synthesis
 * deliberately request a smaller reasoning pass so a fast model stays fast.
 */
export function withGeminiLowLatencySafety<TConfig extends Record<string, any>>(config: TConfig = {} as TConfig): TConfig {
  const native = withGeminiNativeSafety(config) as Record<string, any>;
  return {
    ...native,
    thinkingConfig: {
      ...(native.thinkingConfig || {}),
      thinkingLevel: 'LOW',
      includeThoughts: true,
    },
  } as unknown as TConfig;
}
