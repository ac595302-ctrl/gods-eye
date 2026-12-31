/** Shared presentation identity for original and captured map layers. */
export type NewsMapCategory =
  | 'breaking'
  | 'world'
  | 'politics'
  | 'finance'
  | 'sports'
  | 'pop'
  | 'technology'
  | 'cybersecurity'
  | 'science'
  | 'health'
  | 'climate'
  | 'infrastructure'
  | 'custom';

export const NEWS_CATEGORY_META: Record<NewsMapCategory, { label: string; color: string; symbol: string }> = {
  breaking: { label: 'Breaking', color: '#FF4D6D', symbol: '!' },
  world: { label: 'World', color: '#00E5FF', symbol: 'NW' },
  politics: { label: 'Politics', color: '#60A5FA', symbol: 'GV' },
  finance: { label: 'Finance', color: '#34D399', symbol: '$' },
  sports: { label: 'Sports', color: '#F59E0B', symbol: 'SP' },
  pop: { label: 'Pop Culture', color: '#F472B6', symbol: 'POP' },
  technology: { label: 'Technology', color: '#22D3EE', symbol: 'TX' },
  cybersecurity: { label: 'Cybersecurity', color: '#A78BFA', symbol: 'CY' },
  science: { label: 'Science', color: '#38BDF8', symbol: 'SC' },
  health: { label: 'Health', color: '#2DD4BF', symbol: 'HL' },
  climate: { label: 'Climate', color: '#84CC16', symbol: 'CL' },
  infrastructure: { label: 'Infrastructure', color: '#F97316', symbol: 'IN' },
  custom: { label: 'Custom Layer', color: '#C084FC', symbol: 'PIN' },
};

export const NEWS_CATEGORY_LAYER_IDS: Partial<Record<NewsMapCategory, string>> = {
  world: 'newsWorld',
  politics: 'newsPolitics',
  finance: 'newsFinance',
  sports: 'newsSports',
  pop: 'newsPop',
  technology: 'newsTechnology',
  cybersecurity: 'newsCybersecurity',
  science: 'newsScience',
  health: 'newsHealth',
  climate: 'newsClimate',
  infrastructure: 'newsInfrastructure',
};

