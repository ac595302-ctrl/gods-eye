export type IntelTaskKind = 'conversation' | 'direct' | 'research';

const CONVERSATION_PATTERN = /^(?:hi|hello|hey|yo|sup|thanks|thank you|okay|ok|cool|great|good (?:morning|afternoon|evening)|how are you|who are you|what can you do|bye|goodbye|see you)(?:\s+(?:there|again|bro|dude))?[!.? ]*$/i;
const RESEARCH_SIGNAL_PATTERN = /\b(?:search|find|look up|source|citation|evidence|investigate|research|verify|latest|current|today|news|record|registry|filing|dossier|background check|osint|track|identify|who owns|where is|public records?)\b/i;

export function classifyIntelTask(objective: string): IntelTaskKind {
  const normalized = String(objective || '').replace(/\s+/g, ' ').trim();
  if (!normalized || CONVERSATION_PATTERN.test(normalized)) return 'conversation';
  if (RESEARCH_SIGNAL_PATTERN.test(normalized)) return 'research';
  return 'direct';
}

export function isConversationalIntelTask(objective: string) {
  return classifyIntelTask(objective) === 'conversation';
}

export function isConversationalAnswerSentence(sentence: string) {
  const normalized = String(sentence || '').replace(/\s+/g, ' ').trim();
  return CONVERSATION_PATTERN.test(normalized)
    || /^(?:hi|hello|hey)\b.*\b(?:help|assist)\b/i.test(normalized)
    || /^(?:you'?re welcome|happy to help|glad to help)\b/i.test(normalized);
}
