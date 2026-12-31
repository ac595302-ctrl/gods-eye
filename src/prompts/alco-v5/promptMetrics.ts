export {
  countPromptMarker,
  estimatePromptTokens as estimateAlcoV5PromptTokens,
  measureAlcoV41PromptText as measureAlcoV5PromptText,
  promptNgramOverlap,
} from '../alco-v4-1/promptMetrics';

export type {
  AlcoV41PromptTextMetrics as AlcoV5PromptTextMetrics,
} from '../alco-v4-1/promptMetrics';
