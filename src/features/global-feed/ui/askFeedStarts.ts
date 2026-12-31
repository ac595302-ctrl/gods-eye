import type { Article } from '../../../store/useNewsStore';

/** What a person can ask about the stories on the screen. The questions come from each story's own words, section and date;
 * no model writes them, and none runs before Send. */
export type AskFeedStart = { story: Article; questions: string[] };

type StartStory = Pick<Article, 'id' | 'title' | 'pubDate'> & Partial<Pick<Article, 'category' | 'tags' | 'image'>>;

/** Each kind of story has its own questions, best first. A story's own headline decides; its section only helps where every
 * story of that section has these questions. A story of no known kind gets none: a question that fits any story fits none. */
const KINDS: Array<{ words: RegExp; sections?: RegExp; running?: boolean; sport?: boolean; ask: string[] }> = [
  { words: /\b(outlook|forecasts?|predict(?:s|ed|ion)?|projections?)\b/i,
    ask: ['What does it predict, and for where?', 'How reliable is it?', 'What does it rest on?'] },
  { words: /\b(CVE-\d|zero[- ]day|ransomware|malware|vulnerabilit\w+|phishing|data breach|exploit(?:ed|s)?\b|hack(?:ed|ers?|ing)?\b|cyber[- ]?attacks?)/i, sections: /^cyber/i, running: true,
    ask: ['Who is exposed, and is there a fix?', 'How did the attackers get in?', 'Who is behind it?'] },
  { words: /\b(earthquake|magnitude|hurricane|typhoon|cyclone|storms?|flood(?:s|ing|ed)?|wildfires?|tornado(?:es)?|eruption|volcano|heatwave|blizzard|landslide)\b/i, running: true,
    ask: ['Which places are hit?', 'How many people are affected?', 'What are people there told to do?'] },
  { words: /\b(?:beats?|defeat(?:s|ed)?|thrash(?:es|ed)?|wins?|won|los(?:e|es|t)|draws?|drew)\b.*\b\d{1,3}\s?[-–]\s?\d{1,3}\b|\b\d{1,3}\s?[-–]\s?\d{1,3}\b.*\b(?:win|victory|defeat|loss|draw|highlights)\b|\bhat[- ]trick\b|\bknocked out of\b/i, sport: true,
    ask: ['How was it decided?', 'Who made the difference?', 'What does the result change in the table?'] },
  { words: /\b(crash(?:es|ed)?|collision|derail(?:s|ed|ment)?|explosion|blast|blaze|collapse[sd]?|capsize[sd]?)\b(?!.*\b(?:shares?|stocks?|markets?)\b)/i, running: true,
    ask: ['What is known about the cause?', 'How many people were hurt?', 'Has it happened there before?'] },
  { words: /\b(charged (?:with|over)|sentenced|(?:on|murder|fraud) trial|lawsuits?|sues|sued|indict(?:ed|ment)|verdict|courts?|judge|arrest(?:ed|s)?|convicted|appeals?\b.*\bruling)\b/i, running: true, sport: true,
    ask: ['What is alleged, and what is proven?', 'What does the other side say?', 'What is the next step in court?'] },
  { words: /\b(missiles?|drones?|airstrikes?|strikes? (?:on|in|near|kill)|troops|ceasefire|offensive|shelling|invasion|militar(?:y|ies)|navy|hostages?|war|Gaza|West Bank|(?<!heart |panic |shark |dog )attacks?)\b/i, sections: /^(war|conflict|defen[cs]e|military)/i, running: true,
    ask: ['What is confirmed, and by whom?', 'What do both sides say?', 'How did it come to this?'] },
  { words: /\b(rockets?|spacecraft|orbit|booster|Starship|satellites?|NASA|astronauts?|lunar|moon landing)\b/i,
    ask: ['Did it reach its goals?', 'What comes after this flight?', 'What went wrong, if anything?'] },
  { words: /\b(shares?|stocks?|earnings|revenue|profits?|inflation|interest rates?|tariffs?|bonds?|IPO|merger|acquisition|takeover|Fed|ECB|S&P 500|Nasdaq|oil prices?)\b/, sections: /^(finance|markets?|economy|crypto)/i,
    ask: ['What moved the price?', 'Which companies does it touch?', 'How does it compare with the forecasts?'] },
  { words: /\b(study|clinical trial|researchers|scientists|vaccines?|cancer|patients)\b/i,
    ask: ['How strong is the evidence?', 'Who does it apply to?', 'What did earlier studies find?'] },
  { words: /\b(elections?|votes?|voted|parliament|senate|congress|president|prime minister|ministers?|bill|referendum|coalition|Trump|sanctions)\b/i, sections: /^politics/i, running: true,
    ask: ['How do left and right outlets differ?', 'What does each side want?', 'Who does it affect?'] },
  { words: /\b(launch(?:es|ed)?|unveil(?:s|ed)?|releases?|chips?|smartphone|(?:AI|language) models?|software|app)\b/i, sections: /^(ai\b|artificial)/i,
    ask: ['What is new here, and what is not?', 'How does it compare with its rivals?', 'Who can use it, and when?'] },
];
/** Inside the sports pages a result often has no figures, and "attack" or "offensive" is no war. */
const SPORT = /^sports?\b/i, SPORT_RESULT = /\b(?:beats?|wins?|won|defeat(?:s|ed)?|los(?:e|es|s|t)|knocked out|champions?|into (?:the )?(?:final|semi|quarter)\S*|set up .*\bfinal)\b(?!.*\?)/i;
/** Pages to use or look at, not events: no question about news fits them. */
const NOT_NEWS = /\b(advent|calendar|recipes?|quiz|puzzles?|crossword|wordle|horoscope|gift guide|gift ideas|best [\w ]*deals|how to|in pictures|photos of the|newsletter|podcast|things to do)\b/i;
const CHANGED = 'What changed since yesterday?';

const dayOf = (value: number) => { const day = new Date(value); return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime(); };

/** The questions of this kind of story, or none. "Since yesterday" belongs only to a story that is still going on and began
 * before today. */
export function storyQuestions(story: StartStory, now = Date.now()): string[] {
  if (NOT_NEWS.test(story.title)) return [];
  const labels = [story.category, ...(story.tags || [])].filter((value): value is string => Boolean(value)), sport = labels.some(value => SPORT.test(value));
  const kinds = sport ? KINDS.filter(item => item.sport) : KINDS;
  const kind = kinds.find(item => item.words.test(story.title)) || (sport && SPORT_RESULT.test(story.title) ? KINDS.find(item => item.ask[0] === 'How was it decided?') : undefined)
    || kinds.find(item => item.sections && labels.some(value => item.sections!.test(value)));
  if (!kind) return [];
  const published = Date.parse(story.pubDate), before = Number.isFinite(published) && published < dayOf(now);
  return kind.running && before ? [kind.ask[0], CHANGED, ...kind.ask.slice(1)] : kind.ask;
}

/** The stories to start from: those on the screen, in their order. In front is the first one with a photo and questions of
 * its own. Each question shows once; a story whose questions are all in use shows none. */
export function askFeedStarts(stories: readonly Article[], { rows = 4, now = Date.now() }: { rows?: number; now?: number } = {}): AskFeedStart[] {
  const seen = new Set<string>();
  const usable = stories.filter(story => {
    const title = story.title?.trim().toLowerCase();
    if (!title || !story.id || seen.has(title)) return false;
    seen.add(title);
    return true;
  }).slice(0, rows + 8);
  const photo = (story: Article) => /^(https?:|\/)/i.test(story.image || '');
  const lead = usable.slice(0, rows + 1).find(story => photo(story) && storyQuestions(story, now).length) || usable.find(photo) || usable[0];
  if (!lead) return [];
  const used = new Set<string>();
  const take = (story: Article, count: number) => {
    const chosen = storyQuestions(story, now).filter(question => !used.has(question)).slice(0, count);
    chosen.forEach(question => used.add(question));
    return { story, questions: chosen };
  };
  return [take(lead, 3), ...usable.filter(story => story !== lead).slice(0, rows).map(story => take(story, 1))];
}
