import {
  DEEPSEEK_V4_FLASH_MODEL,
  DEEPSEEK_V4_FLASH_ROUTE,
  DEEPSEEK_V4_PRO_MODEL,
  DEEPSEEK_V4_PRO_ROUTE,
  GEMINI_35_FLASH_MODEL,
  GPT_OSS_120B_FREE_MODEL,
  GPT_OSS_120B_FREE_ROUTE,
  NEMOTRON_3_NANO_OMNI_REASONING_FREE_MODEL,
  NEMOTRON_3_NANO_OMNI_REASONING_FREE_ROUTE,
  NEX_N2_PRO_FREE_MODEL,
  NEX_N2_PRO_FREE_ROUTE,
} from './aiModelRoutes';

/** @deprecated Generation-neutral model catalog retained for saved UI imports. */
export type V3Provider = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'groq' | 'cerebras';
export interface V3ModelCapabilities {
  provider: V3Provider;
  model: string;
  label: string;
  structuredJson: number;
  toolCalling: number;
  longContext: number;
  vision: number;
  speed: number;
  reasoning: number;
  cost: number;
  availabilityTier?: 'stable' | 'free-limited' | 'university';
  requiresKey: string[];
  route: string;
}

export const V3_MODEL_CATALOG: V3ModelCapabilities[] = [
  { provider: 'gemini', model: GEMINI_35_FLASH_MODEL, label: 'Gemini 3.5 Flash', structuredJson: .9, toolCalling: .9, longContext: .9, vision: .9, speed: .95, reasoning: .82, cost: .8, requiresKey: [], route: `gemini:${GEMINI_35_FLASH_MODEL}` },
  { provider: 'gemini', model: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro', structuredJson: .95, toolCalling: .94, longContext: .95, vision: .94, speed: .65, reasoning: .96, cost: .55, requiresKey: [], route: 'gemini:gemini-3.5-pro' },
  { provider: 'openrouter', model: DEEPSEEK_V4_FLASH_MODEL, label: 'DeepSeek V4 Flash', structuredJson: .92, toolCalling: .9, longContext: .9, vision: .45, speed: .9, reasoning: .9, cost: .78, requiresKey: ['OPENROUTER_API_KEY'], route: DEEPSEEK_V4_FLASH_ROUTE },
  { provider: 'openrouter', model: DEEPSEEK_V4_PRO_MODEL, label: 'DeepSeek V4 Pro', structuredJson: .95, toolCalling: .93, longContext: .94, vision: .45, speed: .64, reasoning: .97, cost: .6, requiresKey: ['OPENROUTER_API_KEY'], route: DEEPSEEK_V4_PRO_ROUTE },
  { provider: 'openrouter', model: 'auto', label: 'OpenRouter Auto', structuredJson: .82, toolCalling: .8, longContext: .86, vision: .5, speed: .75, reasoning: .88, cost: .7, requiresKey: ['OPENROUTER_API_KEY'], route: 'openrouter:auto' },
  { provider: 'openrouter', model: GPT_OSS_120B_FREE_MODEL, label: 'GPT OSS 120B (Free)', structuredJson: .84, toolCalling: .8, longContext: .82, vision: .2, speed: .62, reasoning: .86, cost: 1, availabilityTier: 'free-limited', requiresKey: ['OPENROUTER_API_KEY'], route: GPT_OSS_120B_FREE_ROUTE },
  { provider: 'openrouter', model: NEX_N2_PRO_FREE_MODEL, label: 'Nex N2 Pro (Free)', structuredJson: .84, toolCalling: .8, longContext: .82, vision: .2, speed: .64, reasoning: .87, cost: 1, availabilityTier: 'free-limited', requiresKey: ['OPENROUTER_API_KEY'], route: NEX_N2_PRO_FREE_ROUTE },
  { provider: 'openrouter', model: NEMOTRON_3_NANO_OMNI_REASONING_FREE_MODEL, label: 'Nemotron 3 Nano Omni Reasoning (Free)', structuredJson: .82, toolCalling: .78, longContext: .8, vision: .3, speed: .7, reasoning: .84, cost: 1, availabilityTier: 'free-limited', requiresKey: ['OPENROUTER_API_KEY'], route: NEMOTRON_3_NANO_OMNI_REASONING_FREE_ROUTE },
  { provider: 'groq', model: 'llama-3.3-70b-versatile', label: 'Groq Llama 3.3 70B', structuredJson: .8, toolCalling: .8, longContext: .75, vision: .1, speed: .95, reasoning: .78, cost: .82, requiresKey: ['GROQ_API_KEY'], route: 'groq:llama-3.3-70b-versatile' },
  { provider: 'cerebras', model: 'qwen-3-235b-a22b-instruct-2507', label: 'Cerebras Qwen 3 235B Instruct', structuredJson: .82, toolCalling: .8, longContext: .8, vision: .1, speed: .94, reasoning: .84, cost: .82, requiresKey: ['CEREBRAS_API_KEY'], route: 'cerebras:qwen-3-235b-a22b-instruct-2507' },
];
export function getAvailableV3Models() { return V3_MODEL_CATALOG.map((model) => ({ ...model, available: true })); }
export function scoreModelForTask(model: V3ModelCapabilities, _profile: any) { return model.reasoning + model.toolCalling + model.structuredJson + model.speed * .25; }
