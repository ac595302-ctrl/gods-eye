import { CONFIG_KEYS, ALLOWED_CONFIG_KEYS } from '../contracts/configKeys';
import { createEnvironmentFileStore } from './environmentFile';
import type { createBraveUsageRuntime } from '../../intel-search/server/braveUsageRuntime';

type SettingsStatusPorts = { getEnv(...names: string[]): string; braveUsageStatus: ReturnType<typeof createBraveUsageRuntime>['braveUsageStatus']; runtimeEnvironmentDirectory(): string };
export function createSettingsStatusRuntime({ getEnv, braveUsageStatus, runtimeEnvironmentDirectory }: SettingsStatusPorts) {
  // BEGIN PRESERVED CONFIG STATUS
const getConfigStatus = () => ({
  models: {
    gemini: Boolean(getEnv("GEMINI_API_KEY", "VITE_GEMINI_API_KEY")),
    openai: Boolean(getEnv("OPENAI_API_KEY")),
    anthropic: Boolean(getEnv("ANTHROPIC_API_KEY")),
    groq: Boolean(getEnv("GROQ_API_KEY", "VITE_GROQ_API_KEY")),
    openrouter: Boolean(getEnv("OPENROUTER_API_KEY", "VITE_OPENROUTER_API_KEY")),
    cerebras: Boolean(getEnv("CEREBRAS_API_KEY")),
  },
  search: {
    tavily: Boolean(getEnv("TAVILY_API_KEY")),
    exa: Boolean(getEnv("EXA_API_KEY")),
    firecrawl: Boolean(getEnv("FIRECRAWL_API_KEY")),
    valyu: Boolean(getEnv("VALYU_API_KEY")),
    brave: Boolean(getEnv("BRAVE_SEARCH_API_KEY")),
    searxng: Boolean(getEnv("SEARXNG_URL")),
    freeFederated: true,
    duckduckgo: true,
    wikimedia: true,
    crossref: true,
    openalex: true,
    pubmed: true,
    arxiv: true,
    gdelt: true,
    openData: true,
  },
  searchUsage: {
    brave: braveUsageStatus(),
  },
  integrations: {
    googleClient: Boolean(getEnv("VITE_GOOGLE_CLIENT_ID")),
    googleSecret: Boolean(getEnv("GOOGLE_CLIENT_SECRET")),
    googleRedirectUri: Boolean(getEnv("GOOGLE_REDIRECT_URI", "VITE_GOOGLE_REDIRECT_URI")),
    googleMaps: Boolean(getEnv("VITE_GOOGLE_MAPS_API_KEY")),
    xClient: Boolean(getEnv("VITE_X_CLIENT_ID")),
    xSecret: Boolean(getEnv("X_CLIENT_SECRET")),
    xCrcSecret: Boolean(getEnv("X_CONSUMER_SECRET", "X_API_SECRET", "TWITTER_CONSUMER_SECRET", "X_CLIENT_SECRET")),
    xRedirectUri: Boolean(getEnv("X_REDIRECT_URI", "VITE_X_REDIRECT_URI")),
    xBearer: Boolean(getEnv("X_BEARER_TOKEN")),
  },
  market: {
    finnhub: Boolean(getEnv("FINNHUB_API_KEY", "VITE_FINNHUB_API_KEY")),
    opensecrets: Boolean(getEnv("OPENSECRETS_API_KEY")),
    webullOpenApi: Boolean(getEnv("WEBULL_APP_KEY") && getEnv("WEBULL_APP_SECRET")),
    webullLevel2Proxy: Boolean(getEnv("WEBULL_LEVEL2_PROXY_URL")),
    webullLevel2Ready: Boolean(getEnv("WEBULL_APP_KEY") && getEnv("WEBULL_APP_SECRET") && getEnv("WEBULL_LEVEL2_PROXY_URL")),
  },
  traffic: {
    ny511: Boolean(getEnv("NY_511_API_KEY")),
    georgia511: Boolean(getEnv("GEORGIA_511_API_KEY")),
    wisconsin511: Boolean(getEnv("WISCONSIN_511_API_KEY")),
    alaska511: Boolean(getEnv("ALASKA_511_API_KEY")),
    arizona511: Boolean(getEnv("ARIZONA_511_API_KEY")),
    idaho511: Boolean(getEnv("IDAHO_511_API_KEY")),
    nevada511: Boolean(getEnv("NEVADA_511_API_KEY")),
    udot511: Boolean(getEnv("UDOT_511_API_KEY")),
    louisiana511: Boolean(getEnv("LOUISIANA_511_API_KEY")),
  },
});

const { writeLocalEnvValues } = createEnvironmentFileStore({ directory: runtimeEnvironmentDirectory, allowedKeys: ALLOWED_CONFIG_KEYS });

function runtimeEnvPayload() {
  const publicRuntimeKeys = new Set([
    "APP_URL",
    "VITE_GOOGLE_CLIENT_ID",
    "VITE_GOOGLE_MAPS_API_KEY",
    "VITE_GOOGLE_REDIRECT_URI",
    "VITE_X_CLIENT_ID",
    "VITE_X_REDIRECT_URI",
  ]);

  return Object.fromEntries(
    CONFIG_KEYS
      .filter(({ key, aliases }) => publicRuntimeKeys.has(key) || aliases.some((alias) => publicRuntimeKeys.has(alias)))
      .flatMap(({ key, aliases }) => [key, ...aliases].map((name) => [name, getEnv(name)]))
      .filter(([, value]) => Boolean(value))
  );
}

  // END PRESERVED CONFIG STATUS
  return { getConfigStatus, writeLocalEnvValues, runtimeEnvPayload };
}
