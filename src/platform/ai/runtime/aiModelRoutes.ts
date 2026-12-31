export const DEEPSEEK_V4_FLASH_MODEL = 'deepseek/deepseek-v4-flash';
export const DEEPSEEK_V4_FLASH_ROUTE = `openrouter:${DEEPSEEK_V4_FLASH_MODEL}`;
export const DEEPSEEK_V4_PRO_MODEL = 'deepseek/deepseek-v4-pro';
export const DEEPSEEK_V4_PRO_ROUTE = `openrouter:${DEEPSEEK_V4_PRO_MODEL}`;
export const NEMOTRON_3_ULTRA_FREE_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
export const NEMOTRON_3_NANO_OMNI_REASONING_FREE_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
export const NEMOTRON_3_NANO_OMNI_REASONING_FREE_ROUTE = `openrouter:${NEMOTRON_3_NANO_OMNI_REASONING_FREE_MODEL}`;
export const GPT_OSS_120B_FREE_MODEL = 'openai/gpt-oss-120b:free';
export const GPT_OSS_120B_FREE_ROUTE = `openrouter:${GPT_OSS_120B_FREE_MODEL}`;
export const GPT_OSS_20B_FREE_MODEL = 'openai/gpt-oss-20b:free';
export const DOLPHIN_MISTRAL_24B_VENICE_FREE_MODEL = 'cognitivecomputations/dolphin-mistral-24b-venice-edition:free';
export const GEMMA_4_31B_IT_FREE_MODEL = 'google/gemma-4-31b-it:free';
export const NEX_N2_PRO_FREE_MODEL = 'nex-agi/nex-n2-pro:free';
export const NEX_N2_PRO_FREE_ROUTE = `openrouter:${NEX_N2_PRO_FREE_MODEL}`;
export const QWEN_37_PLUS_MODEL = 'qwen/qwen3.7-plus';
export const QWEN_36_FLASH_MODEL = 'qwen/qwen3.6-flash';
export const MINIMAX_M3_MODEL = 'minimax/minimax-m3';
export const GEMINI_35_FLASH_MODEL = 'gemini-3.5-flash';
export const READER_AI_MODEL = GEMINI_35_FLASH_MODEL;

export type ConfiguredAISettings = {
  aiProvider?: 'gemini' | 'groq' | 'openrouter' | 'unconfigured';
  geminiModel?: string;
  openrouterModel?: string;
  groqModel?: string;
};

export function configuredAIModelRoute(
  settings: ConfiguredAISettings,
  quality: 'flash' | 'pro' = 'flash',
) {
  switch (settings.aiProvider || 'gemini') {
    case 'openrouter':
      return quality === 'pro' ? DEEPSEEK_V4_PRO_ROUTE : `openrouter:${settings.openrouterModel || DEEPSEEK_V4_FLASH_MODEL}`;
    case 'groq':
      return `groq:${settings.groqModel || 'llama-3.3-70b-versatile'}`;
    case 'gemini':
      return `gemini:${quality === 'pro' ? 'gemini-3.5-pro' : settings.geminiModel || GEMINI_35_FLASH_MODEL}`;
    default:
      return 'unconfigured:selection-required';
  }
}
