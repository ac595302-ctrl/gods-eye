/** A model's readable name from its ID: "gpt-6.1-terra" is "GPT-6.1 Terra". A provider path ("openai/gpt-6.1") keeps its last part. */
export const modelName = (id: string): string => { const [head = '', next = '', ...tail] = (id.split('/').pop() || '').split('-'); const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  return head.toLowerCase() === 'gpt' ? [`GPT-${next}`, ...tail.map(cap)].join(' ') : [head, next, ...tail].filter(Boolean).map(cap).join(' '); };
/** The stored form "engine:model:effort" in words: "GPT-6.1 Terra · medium". A plain ID stays a name. */
export const modelLabel = (stored: string): string => { const [engine, model, effort] = String(stored || '').split(':'); return model ? [modelName(model), effort].filter(Boolean).join(' · ') : modelName(engine || ''); };
