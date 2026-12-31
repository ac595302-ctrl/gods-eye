export type WrappedProvider = 'openai' | 'anthropic' | 'openrouter' | 'groq' | 'cerebras' | 'unconfigured';

type GoogleRoute = {
  kind: 'google';
  model: string;
};

type WrappedRoute = {
  kind: 'wrapped';
  provider: WrappedProvider;
  model: string;
};

export type ModelRoute = GoogleRoute | WrappedRoute;

const WRAPPED_PROVIDERS: WrappedProvider[] = ['openai', 'anthropic', 'openrouter', 'groq', 'cerebras'];
const GOOGLE_ROUTE_PREFIXES = ['gemini', 'google'];

export function normalizeModelName(model: string): string {
  return model.startsWith('models/') ? model.replace(/^models\//, '') : model;
}

export function getModelRoute(rawModel: string): ModelRoute {
  const model = normalizeModelName(rawModel);
  const separatorIndex = model.indexOf(':');
  if(model==='unconfigured:selection-required')return {kind:'wrapped',provider:'unconfigured',model:'selection-required'};

  if (separatorIndex !== -1) {
    const possibleProvider = model.slice(0, separatorIndex);
    if (GOOGLE_ROUTE_PREFIXES.includes(possibleProvider)) {
      return {
        kind: 'google',
        model: normalizeModelName(model.slice(separatorIndex + 1)),
      };
    }

    const wrappedProvider = possibleProvider as WrappedProvider;
    if (WRAPPED_PROVIDERS.includes(wrappedProvider)) {
      return {
        kind: 'wrapped',
        provider: wrappedProvider,
        model: model.slice(separatorIndex + 1),
      };
    }
    if(!possibleProvider.includes('/'))throw new Error('This provider route is no longer supported. Select a supported model before sending.');
  }

  // Bare slash-form IDs (e.g. "deepseek/deepseek-v4-flash") are OpenRouter
  // model names, never Google models; routing them to Gemini would 404.
  if (model.includes('/')) {
    return {
      kind: 'wrapped',
      provider: 'openrouter',
      model,
    };
  }

  return {
    kind: 'google',
    model,
  };
}

export function getModelProvider(rawModel: string): WrappedProvider | 'gemini' {
  const route = getModelRoute(rawModel);
  return route.kind === 'google' ? 'gemini' : route.provider;
}

export type ModelCapabilities = {
  supportsStreaming: boolean;
  supportsNativeThinking: boolean;
  provider: 'gemini' | 'anthropic' | WrappedProvider;
};

const NATIVE_THINKING_GEMINI_PATTERN = /gemini-2(?:\.5|-5)|gemini-3/i;
const NATIVE_THINKING_WRAPPED_PATTERN = /deepseek-r1|qwq|reasoning|o1-|o3-|claude-(sonnet|opus|haiku)-4/i;

export function getModelCapabilities(model: string): ModelCapabilities {
  const route = getModelRoute(model);
  if (route.kind === 'google') {
    return {
      supportsStreaming: true,
      supportsNativeThinking: NATIVE_THINKING_GEMINI_PATTERN.test(route.model),
      provider: 'gemini',
    };
  }
  if (route.provider === 'anthropic') {
    return {
      supportsStreaming: true,
      supportsNativeThinking: true,
      provider: 'anthropic',
    };
  }
  return {
    supportsStreaming: true,
    supportsNativeThinking: NATIVE_THINKING_WRAPPED_PATTERN.test(route.model),
    provider: route.provider,
  };
}
