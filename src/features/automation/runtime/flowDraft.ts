import { FLOW_LIMITS, WEEKDAYS, clip, flowBlanks, makeFlow, makeStep, stepKind, stepsWithoutInput, whenProblem, type Flow, type FlowStep, type FlowValue, type FlowWhen, type StepKindId, type Weekday } from './flowModel';
import { GONE, Reader, type Span, type Word } from './flowDraftWords';

/**
 * A sentence becomes a draft workflow by fixed local rules (21 Dec 2026): no model, no request, about a millisecond.
 * "Every morning find news about Panama ports and write a short report" gives two steps and a time.
 *
 * The rules take the known phrases out (when it runs, what it does, how recent, how many, tickers, addresses). What is
 * left is the topic, so "taiwan chip story" and "panamas ports" work. Words that nothing used come back in `unused`; a
 * blank that nobody can fill from the sentence stays a question in `asks`.
 */
export type FlowDraft = {
  flow: Flow;
  /** The person's own words that decided something, and what they became. */
  understood: { words: string; means: string }[];
  /** The person's words that nothing used, in their order; '' when there are none. */
  unused: string;
  /** Questions for the blanks, first one first. A question without a step is about when it runs, or that no step was found. */
  asks: { stepId?: string; control?: string; ask: string }[];
};

// --- Small parts of the patterns ---------------------------------------------------------------------------------------
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, 'a couple of': 2, 'couple of': 2, two: 2, 'a few': 3, few: 3, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45 };
const NUM = '(\\d+|a couple of|couple of|a few|few|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty-five|forty)';
const toNumber = (word: string) => NUMBER_WORDS[word.toLowerCase()] ?? Number(word);
const DAYS: Record<string, Weekday> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const DAY = '(?:mon|tues?|wednes|thurs?|fri|satur|sun)days?|(?:mon|tue|wed|thu|fri|sat|sun)\\b';
const HOUR = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)', HALF = "(a\\.?m\\b\\.?|p\\.?m\\b\\.?|(?:o'?clock\\s+)?in the (?:morning|afternoon|evening)|o'?clock)";
const CLOCK = `(?:at|by|around|@)\\s*${HOUR}(?:\\s*[:.h]\\s*(\\d{2}))?\\s*${HALF}?(?![\\d%])(?!\\s*(?:%|percent|(?:\\w+\\s+)?(?:stories|articles|results)))`;
const ME = '(?:me|us)', ART = '(?:(?:a|an|the|my|one|this|that|another)\\s+)?';
const ADJ = '(?:(?:short|brief|quick|small|long|longer|full|detailed|deep|complete|good|nice|simple|plain|written|daily|weekly|morning|evening|clear|little|proper|new|final|sourced|same|one-page|single)\\s+)*';
const NOUN = '(?:stor(?:y|ies)|articles?|news|headlines?|reports?|pieces?|posts?|updates?)';
/** What an earlier step found, in the person's words. */
const IT = `(?:it|them|this|these|those|all(?:\\s+of)?(?:\\s+(?:it|them|this|these))?|everything(?:\\s+(?:it|you)\\s+(?:finds?|found))?|each(?:\\s+one)?|(?:(?:all|each|every)\\s+)?(?:(?:the|your|these|those|all)\\s+)?(?:(?:new|full|whole)\\s+)?(?:stor(?:y|ies)|results?|events?|articles?|news|items?|names?|answers?|headlines?|findings?|sources?|reports?|summary|companies|people|places))`;
const MAKE = '(?:write|make|create|draft|build|prepare|generate|produce|compile|send|give|get|do|show|turn|want|need|have)';
const PAPER = '(?:reports?|briefs?(?!\\s+(?:summary|overview|recap|note|message|timeline|list|report))|briefings?|dossiers?|digests?|write-?ups?|memos?|(?:source|plain|simple) lists?|lists? of (?:the )?(?:sources|results|stories|links))';
const OUT = `(?:${PAPER}|summar(?:y|ies)|overview|recap|time ?lines?|chronology|table|csv|spreadsheet|file|list|message|notification|note|alert|map)`;
const VERBS = '(?:write|make|draft|create|build|prepare|give|send|save|keep|store|put|add|tell|notify|alert|ping|warn|let|show|summari[sz]e|compare|explain|translate|research|investigate|pull|extract|list|ask|export|download|read|check|find|get|search|sort|order|arrange|drop|leave|ignore|skip|filter|map|pin|turn|use|only|rank|remember|collect|look|monitor|watch|do)';
/** The start of a new instruction, also without "and" before it. */
const NEXT = `(?:please\\s+)?(?:(?:tell|notify|alert|ping|warn|message|remind)\\s+${ME}\\b|let\\s+${ME}\\s+know\\b|${MAKE}\\s+(?:${ME}\\s+)?(?:${IT}\\s+(?:in(?:to)?|on|as)\\s+)?${ART}${ADJ}${OUT}\\b|(?:put|add|save|keep|store|show|sort|order|arrange|pin|place|mark|map|remember|export|download|translate|compare|explain|rank|list|send|read)\\s+(?:${ME}\\s+)?${IT}\\b|(?:put|add|save|store|export|download)\\s+(?:to|in|into|on|as)\\b|(?:keep|leave)\\s+(?:only|out)\\b|summari[sz]e\\b|(?:ignore|exclude)\\b)`;
const INORDER = '(?:in\\s+(?:the\\s+)?(?:(?:right|correct|proper)\\s+)?(?:order(?!\\s+to\\b)|time order|date order|chronological)|chronologically|by (?:date|time)|(?:the )?(?:oldest|newest|latest|earliest) first)\\b';
/** Words that end a subject: a new instruction, a time, or where the result goes. A comma ends it only before those. */
const STOP = `(?=\\s*(?:${GONE}|[;.!?](?:\\s|$)|$|,\\s*(?:${GONE}|$|(?:and\\s+|then\\s+|also\\s+|please\\s+)*(?:${VERBS}\\b|${NEXT})))|\\s+${NEXT}|\\s(?:and|then|&|plus|also)\\s+(?:(?:then|also|please)\\s+)*(?:${VERBS}\\b|(?:a|an)\\s+${ADJ}${OUT}\\b|\\w+\\s+(?:it|them|this|these|me)\\b)|\\s+(?:without(?!\\s+borders)|except|excluding|ignoring|but not)\\b|\\s+${INORDER}|\\s+(?:from|in|within|over|during)\\s+the\\s+(?:last|past)\\b|\\s+(?:in|into|as|to|on|with)\\s+(?:a|an|my|the)?\\s*${ADJ}(?:unified\\s+)?(?:report|brief|summary|time ?line|chronology|file|table|csv|spreadsheet|memory|(?:world\\s+)?map)\\b)`;
const PLACE_AFTER_NEW = '(?!\\s+(?:york|zealand|delhi|jersey|orleans|mexico|hampshire|caledonia|guinea|south wales|england|haven|deal)\\b)';
const FRESH = `(?:(?:latest|newest|recent|breaking|fresh|big|important|major|relevant|top|good|interesting|other|more|main|today['’]?s|new${PLACE_AFTER_NEW})\\s+)*`;
/** The verb that asks for something, with its small words. */
const LOOK = `(?:(?<=(?:^|[,;.${GONE}]|\\b(?:and|then|please|to|also|you|just|always|now))\\s*)(?:find|get|search(?:\\s+for)?|look(?:\\s+(?:up|for|out for))?|collect|gather|fetch|check|read|show|give|pull|bring|grab|see|want|need|send|watch(?:\\s+(?:out\\s+)?for)?|monitor|track|follow|any)\\s+(?:${ME}\\s+)?(?:(?:for|on)\\s+)?)?`;

/** The companies that people write most in place of a symbol. The list stays short and local: the sentence is read at each
 * pause, at once and offline, and its words go to no search service. Any other company is found by the stock field. */
const SYMBOLS: Record<string, string> = Object.fromEntries('nvidia:NVDA nvda:NVDA tesla:TSLA tsla:TSLA apple:AAPL aapl:AAPL microsoft:MSFT msft:MSFT amazon:AMZN amzn:AMZN google:GOOGL googl:GOOGL goog:GOOG alphabet:GOOGL meta:META facebook:META netflix:NFLX nflx:NFLX intel:INTC intc:INTC amd:AMD tsmc:TSM tsm:TSM broadcom:AVGO avgo:AVGO qualcomm:QCOM qcom:QCOM micron:MU asml:ASML arm:ARM boeing:BA lockheed:LMT raytheon:RTX northrop:NOC oracle:ORCL salesforce:CRM adobe:ADBE cisco:CSCO ibm:IBM uber:UBER disney:DIS walmart:WMT costco:COST target:TGT nike:NKE starbucks:SBUX pfizer:PFE moderna:MRNA jpmorgan:JPM goldman:GS visa:V mastercard:MA exxon:XOM chevron:CVX shell:SHEL ford:F coinbase:COIN gamestop:GME spy:SPY qqq:QQQ'.split(' ').map(pair => pair.split(':')));
const NOT_SYMBOLS = new Set('A I AI US USA UK EU UN CEO CSV PDF AM PM NEW AND OR THE FOR ME IT GDP CPI NATO OSINT WHO IMF FBI CIA ETF IPO SEC FED OPEC TELL WHEN IF NEWS OK URL ET PT GMT UTC RSS SMS TV'.split(' '));
const MARKET = '(?:stocks?(?!\\s+(?:markets?|exchanges?))|shares?|tickers?|watch ?list|stock prices?|quotes?|portfolio)';
const MOVED = /\b(?:mov(?:e[sd]?|ing)|up|down|ris(?:es?|ing)|rose|fall(?:s|ing)?|fell|chang(?:e[sd]?|ing)|gain(?:s|ed)?|drop(?:s|ped)?|jump(?:s|ed)?|sink[s]?|lose[s]?|swing[s]?)\s+(?:by\s+|for\s+)?(?:at least\s+|more th[ae]n\s+|over\s+|about\s+|around\s+)?(\d+(?:\.\d+)?)\s*(?:%|percent|per cent|pct)/i;
/** "Which moved the most", "top gainers": the largest move first. */
const MOST = /\b(?:(?:has|have|had)\s+)?(?:mov(?:ed?|es|ing)|chang(?:ed?|es)|swung|rose|ris(?:e|es|en)|gain(?:s|ed)?|climb(?:s|ed)?|jump(?:s|ed)?|w[eo]nt? up|fell|fall(?:s|en)?|los[et]s?|drop(?:s|ped)?|sank|w[eo]nt? down)\s+(?:the\s+)?most\b|\b(?:(?:the|all|my)\s+)*(?:biggest|largest|top|best|worst|main)\s+(?:(?:stock|market)\s+)?(?:movers?|moves?|gainers?|winners?|losers?)\b|\b(?:movers|gainers|losers)\b|\b(?:what|which(?:\s+(?:stocks?|ones?|shares?))?)\s+(?:(?:has|have|is|are)\s+)?(?:moved|moving|moves|changed)\b(?:\s+(?:the\s+)?most\b)?/i;
/** "They move", "the price drops": about the stocks that the sentence names. */
const THEY_MOVE = /^\s*(?:(?:they|it|these|those|either|both|one|any)(?:\s+of\s+them)?|(?:the|their|its)\s+(?:price|stock|share)s?|prices?)\s+(?:(?:start|begin)s?\s+to\s+|(?:is|are|has|have|suddenly|really)\s+)*(?=(?:mov(?:e[sd]?|ing)|chang(?:e[sd]?|ing)|ris(?:es?|ing)|fall(?:s|ing)?|drop(?:s|ped|ping)?|jump(?:s|ed)?|climb(?:s|ed)?|sinks?|swings?|go(?:es)?\s+(?:up|down))\b)/i;
/** The symbols that are no name of a company or a word, so that "watch AAPL and NVDA" is about stocks. */
const TICKERS = new Set('NVDA TSLA AAPL MSFT AMZN GOOGL GOOG NFLX INTC TSM AVGO QCOM SPY QQQ'.split(' '));
const UNUSUAL = /\b(?:unusual|strange|odd|abnormal|suspicious)\s+(?:stock\s+|options?\s+)?(?:trading|trades?|volumes?|activity|options|flow|moves?)|\b(?:options?|order)\s+flow\b|\b(?:volume|trading)\s+spikes?\b/i;
/** Places that a workflow cannot send to. */
const CHANNEL = '(?:(?:an?|my|the)\\s+)?(?:e-?mails?|mail|gmail|outlook|sms|text(?:\\s+message)?|whatsapp|telegram|slack|discord|teams)';
const MAIL = '(?:(?:new|important|urgent|unread)\\s+)*(?:e-?mails?|mails?|inbox|messages?|notifications?|dms?|gmail|slack|discord|teams|telegram|whatsapp|outlook)';

// --- The person's subject ------------------------------------------------------------------------------------------------
/** Words that lead to a subject and are not part of it. */
const LEAD = new Set('a an the any all some my our your me us i we you they this that these those please pls plz so ok okay hey hi hello just also and or then but if of about on for regarding concerning to in from with is are be there it its latest newest recent breaking fresh now again only every each which what more something anything everything stuff things info information news story stories article articles headline headlines'.split(' '));
/** Verbs that ask for work. In front of a subject they are not part of it; inside it they are ("apple watch"). */
const ASKING = new Set('find get search look read write make create draft build prepare generate send show give save keep store put add check collect gather fetch watch monitor track follow tell notify alert list use start run set do help let ask see open bring pull want need like would could can will should try go begin know when whenever'.split(' '));
const TAIL = new Set('and or then please pls plz me us for in from to with every at on of about the a an is are too also that now again it thanks thank you by as so all if when but my'.split(' '));
/** Small words that say nothing about what to do; they are never reported as not used. */
const SMALL = new Set([...LEAD, ...TAIL, ...ASKING, 'happen', 'happens', 'happened']);
SMALL.delete('news');
/** Work that no step does; in front of "news" it is no subject. */
const CANNOT = /^(?:print|fax|post|publish|upload|tweet|share|forward|play|delete|remove|block|stop|hide|open|buy|sell|call)$/i;
/** Behind a subject these are no part of it: "news about bonds simply". */
const MANNER = /^(?:simply|briefly|quickly|shortly|happen(?:s|ed)?)$/;
const isNew = (words: Word[], index: number) => words[index].said.toLowerCase() === 'new' && !/^(?:york|zealand|delhi|jersey|orleans|mexico|hampshire|caledonia|guinea|south|england|haven|deal)$/i.test(words[index + 1]?.said || '');
/** A subject without the small words around it. */
function trimmed(words: Word[], asking = false): Word[] {
  let from = 0, to = words.length;
  const said = (index: number) => words[index].said.toLowerCase();
  while (from < to && (LEAD.has(said(from)) || isNew(words, from) || (asking && ASKING.has(said(from))))) from += 1;
  while (to > from && (TAIL.has(said(to - 1)) || (to - from > 1 && MANNER.test(said(to - 1))) || (asking && to - from > 1 && /^(?:search|find|get|show|check|new)$/.test(said(to - 1))))) to -= 1;
  return words.slice(from, to);
}
const VAGUE = /^(?:it|this|that|them|these|those|the results?|results?|what (?:it|you) finds?|everything|more|further|deeper|memory)$/i;
/** "Panama, Suez or Bosporus" finds any of the three: a comma stands between choices. */
const choices = (subject: string) => /,|\bor\b/i.test(subject) ? subject.split(/\s*(?:,|\bor\b|\band\b)\s*/i).map(part => part.trim()).filter(Boolean).join(', ') : subject;
const splitWords = (subject: string) => subject.split(/\s*(?:,|\bor\b|\band\b|&)\s*/i).map(word => word.replace(/^["“”']+|["“”']+$/g, '').trim()).filter(Boolean).map(word => clip(word, 80)).slice(0, 12);
const storyOf = (subject: string): FlowWhen => ({ kind: 'story', words: splitWords(subject), match: /\band\b|&/i.test(subject) && !/,|\bor\b/i.test(subject) ? 'all' : 'any', topics: [] });

/** The text names a stock: a symbol, a company that has one, or "my watchlist". */
const namesStock = (said: string) => new RegExp(`\\b${MARKET}\\b`, 'i').test(said) || /\$[A-Z]{1,5}\b/.test(said) || said.split(/[\s,.;]+/).some(word => Object.hasOwn(SYMBOLS, word.toLowerCase()) || (/^[A-Z]{2,5}$/.test(word) && !NOT_SYMBOLS.has(word)));
/** The words after "about", up to the next instruction. */
function after(reader: Reader, lead: string, from = 0): Word[] {
  const match = new RegExp(`(?<![\\p{L}\\p{N}])(?:${lead})\\s+([^${GONE}]+?)${STOP}`, 'iu').exec(reader.rest.slice(from));
  if (!match) return [];
  const end = from + match.index + match[0].length;
  return trimmed(reader.inside({ start: end - match[1].length, end }));
}
/** A question without the "and" that leads to the next instruction. */
const ended = (words: Word[]) => { let to = words.length; while (to && /^(?:and|then|also|please|&)$/i.test(words[to - 1].said)) to -= 1; return words.slice(0, to); };
const spanOf = (words: readonly Word[]): Span => ({ start: words[0].start, end: words.at(-1)!.end });

// --- When it runs --------------------------------------------------------------------------------------------------------
const pad = (value: number) => String(value).padStart(2, '0');
function clockFrom(hour: string | undefined, minute: string | undefined, half: string | undefined, fallback: string): string {
  if (!hour) return fallback;
  let value = toNumber(hour);
  if (value > 24) return fallback;
  const evening = half && /^p|afternoon|evening/i.test(half), morning = half && /^a|morning/i.test(half);
  if (evening && value < 12) value += 12;
  if (morning && value === 12) value = 0;
  // "every evening at 7" means 19:00.
  if (!evening && !morning && value < 12 && Number(fallback.slice(0, 2)) >= 17) value += 12;
  return `${pad(value % 24)}:${pad(Number(minute || 0) % 60)}`;
}
/** 09:30 in New York on the clock of this computer. */
function marketClock(hour: number, minute: number, now: number): string {
  const there = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'America/New_York' })), here = new Date(now), apart = Math.round((here.getTime() - there.getTime()) / 900_000) * 900_000;
  const at = new Date(new Date(2026, 0, 1, hour, minute).getTime() + apart);
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
const TRIGGER = "(?:as soon as|the (?:moment|minute|second)(?: that)?|when(?:ever)?|if|once(?=\\s+(?:there|a|an|any|new|the|some|it)\\b)|(?:each|every|any) ?time|in case)";
const COMES = '(?:(?:has|have|is|are|was|were|gets?|got)\\s+)?(?:been\\s+)?(?:comes?|came|coming|appears?|appeared|breaks?|broke|arrives?|arrived|published|posted|released|reported|shows?|showed|drops?|dropped|lands?|landed|happens?|happened|out|pops?|there|available|found|mentioned|in the (?:news|headlines)|makes? (?:the )?(?:news|headlines))(?:\\s+(?:in|out|up|online))*';
const HEAD = new RegExp(`^\\s*(?:(?:there(?:['’]?s|\\s+(?:is|are|will be|has been|have been|was|were))?|(?:you|i|we|it)\\s+(?:finds?|gets?|sees?|hears?|have|has|spots?)|(?:something|anything|someone|somebody|stuff))(?:\\s+|$))*(?:(?:a|an|any|some|the|another|one|more|of|my)\\s+)*${FRESH}(?:${NOUN}(?:\\s+(?:${NOUN}))?(?:\\s+|$))?(?:(?:that|which)\\s+)?(?:(?:is|are)\\s+)?((?:about|on|for|mention(?:s|ing)?|has|have|with|says?|cover(?:s|ing)?|regarding|related to|concerning|of|in|from|around)\\s+|(?:happen(?:s|ed|ing)?|chang(?:es?|ed|ing)|goes? on|going on|comes? up|new)\\s+(?:in|with|at|to|on|about|around)\\s+)?(?:(?:the|a|an|any|some)\\s+)*`, 'i');

type When = { when: FlowWhen; /** "With an alert": where it stands in the text. */ tells?: number; /** "When they move", without how much. */ moves?: boolean; /** A story clause beside a fixed time: what to look for at that time. */ topic?: Word[]; /** The person starts it, in so many words. */ byHand?: boolean };
function readWhen(reader: Reader, now: number): When {
  reader.take(new RegExp(`,?\\s*\\b${TRIGGER}\\s+(?:it|this|that|they|you|everything|the (?:report|result|answer|workflow|run|work|summary|file|job|list)s?)(?:\\s+(?:is|are|has|have|gets?)|['’]s)?\\s+(?:all\\s+)?(?:ready|done|finish(?:es|ed)?|completed?|over)\\b`, 'i'), 'at the end');
  if (reader.take(/\b(?:only\s+)?when(?:ever)? (?:i|we) (?:press|click|tap|start|run|ask|want|say|need|push|tell)\b(?: (?:run|it|you|to|start|play|this|for it|the button))*/i, 'when you press Run') || reader.take(/\bby hand\b|\bmanually\b/i, 'when you press Run')) return { when: { kind: 'hand' }, byHand: true };
  if (reader.take(/\b(?:when(?:ever)?|every ?time|each time|as soon as)\s+(?:the app|i|god.?s eye|it)\s+(?:opens?|starts?|launch(?:es)?)(?:\s+(?:the app|god.?s eye|it|up))*(?=[\s,.;]|$)|\b(?:on|at) (?:open|launch|start(?:-?up)?)\b/i, 'when the app opens')) return { when: { kind: 'open' } };
  const timed = readTimes(reader, now);
  const alert = reader.take(new RegExp(`\\b${TRIGGER}\\s+(?:(?:i|we)\\s+get\\s+|there(?:['’]?s| is)\\s+)?(?:(?:the|this|my|an|any|a|new)\\s+)*(?:[“"]([^”"]{1,120})[”"]\\s+)?alerts?\\b(?:\\s+(?:(?:about|for|on|named|called)\\s+)?[“"]([^”"]{1,120})[”"]|\\s+(?:about|for|on|named|called)\\s+([^${GONE},;.]+?)|\\s+(?!comes?\\b|fires?\\b|triggers?\\b|is\\b|goes\\b|arrives?\\b|rings\\b|appears?\\b)([^${GONE},;.]{2,80}?)(?=\\s+(?:comes?|fires?|triggers?|is raised|goes off|arrives?|rings)\\b))?\\s*(?:comes?(?: in)?|fires?|triggers?|is raised|goes off|arrives?|rings|appears?|(?=[,${GONE}]|$))`, 'i'), 'when an alert comes');
  if (alert && !timed) return { when: { kind: 'alert', ruleId: '', ruleName: clip((alert[1] || alert[2] || alert[3] || alert[4] || '').replace(/^the\s+/i, '').trim(), 160) } };
  // "When …": a story, unless it is about prices or messages. "Research if …" is a question and no start.
  const clause = new RegExp(`(?<!\\b(?:research|investigate|explain|find out|look into|ask|wonder|know|decide|tell the model)\\s+(?:\\w+\\s+)?)\\b${TRIGGER}\\s+([^${GONE}]+?)${STOP}`, 'i').exec(reader.rest);
  if (clause) {
    const said = clause[1], end = clause.index + clause[0].length, start = end - said.length, symbol = /\$[A-Z]{1,5}\b/.test(said) || said.split(/[\s,]+/).some(word => Object.hasOwn(SYMBOLS, word.toLowerCase()) || (/^[A-Z]{2,5}$/.test(word) && !NOT_SYMBOLS.has(word)));
    const aboutStory = new RegExp(`\\b${NOUN}\\b`, 'i').test(said), market = UNUSUAL.test(said) || (new RegExp(`\\b${MARKET}\\b`, 'i').test(said) && !aboutStory) || (MOVED.test(said) && symbol), mail = !aboutStory && new RegExp(`\\b${MAIL}\\b`, 'i').test(said);
    if (market || mail) {
      // No event tells when a price moves or a message comes, so it looks at short steps of time.
      const minutes = mail ? 15 : 30;
      reader.use({ start: clause.index, end: start }, timed ? 'at that time' : `it looks every ${minutes} minutes`);
      return { when: timed || { kind: 'every', minutes } };
    }
    const they = aboutStory ? null : THEY_MOVE.exec(said);
    if (they && namesStock(reader.rest)) {
      const much = MOVED.exec(said);
      reader.use({ start: clause.index, end: much ? start + they[0].length : end }, timed ? 'at that time' : much ? 'it looks every 30 minutes' : 'it looks every 30 minutes for a move of 2 percent or more');
      return { when: timed || { kind: 'every', minutes: 30 }, moves: !much };
    }
    const tail = new RegExp(`(?:^|\\s+)${COMES}\\s*$`, 'i').exec(said);
    let body = tail && !/^\s*(?:out|there|new)\s*$/i.test(tail[0].replace(/^\s*(?:is|are)\s+/i, 'x ')) ? said.slice(0, tail.index) : said;
    const noun = new RegExp(`(?:^|\\s+)(?:new\\s+)?${NOUN}\\s*$`, 'i').exec(body);
    if (noun) body = body.slice(0, noun.index);
    const head = HEAD.exec(body)!, subject = trimmed(reader.inside({ start: start + head[0].length, end: start + body.length }));
    reader.use({ start: clause.index, end }, timed ? 'what to look for' : 'when a story comes in');
    if (timed) return { when: timed, topic: subject };
    if (!subject.length) return { when: { kind: 'story', words: [], match: 'any', topics: [] } };
    // "When Nvidia announces new chips": both sides must be in the story; the verb would only make it miss stories.
    const verb = noun || head[1] ? -1 : subject.findIndex((word, index) => index > 0 && index < subject.length - 1 && /^(?:announces?|launch(?:es)?|releases?|signs?|buys?|sells?|wins?|loses?|closes?|opens?|hits?|attacks?|changes?|raises?|cuts?|says?|goes|gets?|starts?|stops?|ends?|bans?|strikes?|moves?|reach(?:es)?|makes?|does|has|have|is|are)$/i.test(word.said));
    if (verb > 0) {
      const before = subject.slice(0, verb), rest = trimmed(subject.slice(verb + 1));
      subject[verb].used = false;
      if (rest.length) return { when: { kind: 'story', words: [reader.subject(before), reader.subject(rest)].map(word => clip(word, 80)), match: 'all', topics: [] } };
    }
    return { when: storyOf(reader.subject(subject)) };
  }
  // "Check Nvidia with an alert": it looks at the price by itself. About news, "with an alert" is only the last step.
  const bell = /\bwith\s+(?:(?:an?|some)\s+)?(?:alerts?|notifications?)\b(?!\s+(?:about|for|on)\b)/i.exec(reader.rest);
  if (bell) {
    const price = !timed && namesStock(reader.rest) && !new RegExp(`\\b${NOUN}\\b`, 'i').test(reader.rest), much = MOVED.test(reader.rest);
    reader.use({ start: bell.index, end: bell.index + bell[0].length }, price ? `Tell me: it looks every 30 minutes${much ? '' : ' for a move of 2 percent or more'}` : 'Tell me');
    return { when: timed || (price ? { kind: 'every', minutes: 30 } : { kind: 'hand' }), moves: price && !much, tells: bell.index };
  }
  return { when: timed || { kind: 'hand' } };
}
/** Times: every so often, or on days at a clock time. */
function readTimes(reader: Reader, now: number): FlowWhen | null {
  const bell = reader.take(/\b(?:when|after|before|at|every day (?:when|at)|every time)\s+(?:the\s+)?(?:us\s+|stock\s+)*markets?\s+(open|close)s?(?:ing)?\b/i, 'at the market’s time');
  if (bell) return { kind: 'daily', at: /open/i.test(bell[1]) ? marketClock(9, 30, now) : marketClock(16, 0, now), days: [...WEEKDAYS] };
  const every = reader.take(new RegExp(`\\b(?:every|each)\\s+${NUM}\\s*(minutes?|mins?|min|m|hours?|hrs?|h)\\b`, 'i'), 'how often');
  if (every) return { kind: 'every', minutes: Math.max(1, Math.min(1440, toNumber(every[1]) * (/^h/i.test(every[2]) ? 60 : 1))) };
  if (reader.take(/\b(?:every|each) (?:half(?:[- ]an)?[- ]hour|half hour)\b/i, 'how often')) return { kind: 'every', minutes: 30 };
  if (reader.take(/\b(?:every|each|once an) hour\b|\bhourly\b/i, 'how often')) return { kind: 'every', minutes: 60 };
  const often = reader.take(new RegExp(`\\b(?:(twice)|${NUM}\\s+times)\\s+(?:a|per|each|every)\\s+day\\b`, 'i'), 'how often');
  if (often) return { kind: 'every', minutes: Math.max(15, Math.round(1440 / Math.max(1, often[1] ? 2 : toNumber(often[2])))) };
  const PART = '(?:\\s+(?:in the\\s+)?(morning|afternoon|evening|night)s?)?';
  const week = reader.take(new RegExp(`\\b(?:(?:every|each|on|on all|all)\\s+)?(?:week ?days?|(?:working|business|work) ?days?)${PART}\\b`, 'i'), 'every weekday');
  const dayList = week ? null : reader.take(new RegExp(`\\b(?:(?:every|each|on)\\s+)((?:${DAY})(?:\\s*(?:,|and|&)\\s*(?:and\\s+)?(?:${DAY}))*)${PART}`, 'i'), 'on these days') || reader.take(new RegExp(`\\b((?:mon|tues|wednes|thurs|fri|satur|sun)days(?:\\s*(?:,|and|&)\\s*(?:and\\s+)?(?:${DAY}))*)${PART}`, 'i'), 'on these days');
  const weekend = week || dayList ? null : reader.take(new RegExp(`\\b(?:every|each|on|at)\\s+(?:the\\s+)?weekends?${PART}\\b`, 'i'), 'at weekends');
  const daily = week || dayList || weekend ? null : reader.take(/\b(?:every|each)\s+(?:single\s+)?(day|morning|afternoon|evening|night)s?\b(?:\s+in the (morning|afternoon|evening))?|\bin the (morning|evening)s\b|\bdaily\b(?!\s+(?:mail|telegraph|mirror|express|beast|star))|\bonce (?:a|every) day\b|\bnightly\b/i, 'every day');
  const weekly = week || dayList || weekend || daily ? null : reader.take(/\b(?:every|each|once a) week\b|\bweekly\b/i, 'once a week');
  // A clock time alone is a time of every day.
  const alone = week || dayList || weekend || daily || weekly ? null : reader.take(new RegExp(`\\b(?:at|around)\\s*(?:(\\d{1,2})\\s*[:.]\\s*(\\d{2})\\s*${HALF}?|${HOUR}\\s*${HALF})(?![\\d%])`, 'i'), 'the time, every day');
  if (alone) return { kind: 'daily', at: clockFrom(alone[1] || alone[4], alone[2], alone[3] || alone[5], '08:00'), days: [] };
  if (!week && !dayList && !weekend && !daily && !weekly) return null;
  const part = (week?.[1] || dayList?.[2] || weekend?.[1] || daily?.[2] || daily?.[3] || daily?.[1] || (/night/i.test(daily?.[0] || '') ? 'night' : '')).toLowerCase();
  const fallback = part === 'afternoon' ? '13:00' : part === 'evening' ? '18:00' : part === 'night' ? '21:00' : '08:00';
  const noon = reader.take(/\bat (noon|midday|midnight)\b/i, 'the time'), clock = noon ? null : reader.take(new RegExp(`(?<![\\p{L}\\p{N}])${CLOCK}`, 'iu'), 'the time') || reader.take(new RegExp(`(?<=${GONE}\\s*,?\\s*)(\\d{1,2})(?:\\s*[:.]\\s*(\\d{2}))?\\s*${HALF}`, 'i'), 'the time');
  const at = noon ? (/midnight/i.test(noon[1]) ? '00:00' : '12:00') : clockFrom(clock?.[1], clock?.[2], clock?.[3], fallback);
  const days: Weekday[] = week ? [...WEEKDAYS] : weekend ? [0, 6] : weekly ? [1]
    : dayList ? [...new Set((dayList[1].match(new RegExp(DAY, 'gi')) || []).map(day => DAYS[day.slice(0, 3).toLowerCase()]))].sort() as Weekday[] : [];
  return { kind: 'daily', at, days };
}

const RECENT = 'how recent', MANY = 'how many', ONE_DAY = 'one single day';
/** The choice of "How recent" that holds this time. */
function reach(count: number, unit: string): number {
  const hours = count * (/^h/i.test(unit) ? 1 : /^d/i.test(unit) ? 24 : /^w/i.test(unit) ? 168 : 720);
  return [6, 24, 72, 168, 720].find(choice => hours <= choice) ?? 720;
}
function readRecency(reader: Reader): number | null {
  const last = reader.take(new RegExp(`\\b(?:(?:from|form|in|within|over|during|of|for)\\s+)?(?:only\\s+)?(?:the\\s+)?(?:last|past|previous)\\s+(?:${NUM}\\s*)?(hours?|hrs?|h|days?|weeks?|weaks?|months?)\\b`, 'i'), RECENT);
  if (last) {
    return reach(last[1] ? toNumber(last[1]) : 1, last[2]);
  }
  const only = reader.take(new RegExp(`\\b(?:only|just|max(?:imum)?|at most|up to|not? (?:older|more) than)\\s+(?:(?:from|for|of)\\s+)?(?:the\\s+)?${NUM}\\s*(hours?|hrs?|days?|weeks?|months?)\\b(?:\\s+(?:old|back|of(?=\\s)))?`, 'i'), RECENT) || reader.take(new RegExp(`\\b${NUM}\\s*(hours?|hrs?|days?|weeks?|months?)\\s+(?:old\\b|of(?=\\s+(?:the\\s+)?${NOUN}\\b))`, 'i'), RECENT);
  if (only) return reach(toNumber(only[1]), only[2]);
  if (reader.take(/\b(?:from |of |for )?(?:today|tonight|this morning)(?:['’]?s)?\b/i, RECENT)) return 24;
  if (reader.take(/\b(?:(?:since|from|of) )?yesterday(?:['’]?s)?\b/i, RECENT)) return 72;
  if (reader.take(/\b(?:from |of )?this week(?:['’]?s)?\b/i, RECENT)) return 168;
  if (reader.take(/\b(?:from |of )?this month(?:['’]?s)?\b/i, RECENT)) return 720;
  return null;
}

// --- The sentence --------------------------------------------------------------------------------------------------------
type Hit = { at: number; kind: StepKindId; settings: Record<string, FlowValue> };
const GETS: readonly StepKindId[] = ['find-news', 'check-stocks', 'unusual-trading', 'read-apps', 'read-memory', 'read-page'];

export function draftFromSentence(sentence: string, now = Date.now()): FlowDraft {
  const reader = new Reader(clip(sentence, FLOW_LIMITS.text)), hits: Hit[] = [], rest = () => reader.rest;
  const has = (...kinds: StepKindId[]) => hits.some(hit => kinds.includes(hit.kind)), hit = (kind: StepKindId) => hits.find(item => item.kind === kind);
  const find = (pattern: string) => new RegExp(pattern, 'i').exec(rest());
  const take = (pattern: string | RegExp, means: string) => reader.take(typeof pattern === 'string' ? new RegExp(pattern, 'i') : pattern, means);
  const step = (at: number, kind: StepKindId, settings: Record<string, FlowValue> = {}) => { if (!has(kind)) hits.push({ at, kind, settings }); };
  /** Uses the words as a subject and gives them back in the person's own writing. */
  const subject = (words: Word[], means = 'the subject') => { if (!words.length || VAGUE.test(words.map(word => word.said).join(' '))) return ''; const own = reader.subject(words); reader.use(spanOf(words), means); return own; };

  // An address goes first: its dots and slashes are no punctuation.
  const address = /\bhttps?:\/\/[^\s"”<>]+|\bwww\.[^\s"”<>]+|(?<=\b(?:read|open|check|page|site|website|from|of)\s)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|gov|edu|io|co|uk|news|info|eu|de|fr|es|int)\b(?:\/[^\s"”<>]*)?/i.exec(rest());
  if (address) {
    const url = address[0].replace(/[),.;!?]+$/, '');
    step(address.index, 'read-page', { address: /^https?:/i.test(url) ? url : `https://${url}` });
    reader.use({ start: address.index, end: address.index + url.length }, 'the page to read');
    take(`\\b(?:read|open|check|get)\\s+(?:${ME}\\s+)?(?:(?:this|the|a|that)\\s+)?(?:web ?)?(?:page|site|website|link|article|url)?(?=\\s*${GONE})`, 'Read a page');
  } else {
    const page = take(/\b(?:read|open)\s+(?:this|the|a|that|one)\s+(?:web ?)?(?:page|site|website|link|url)\b/i, 'Read a page');
    if (page) step(page.index, 'read-page', { address: '' });
  }
  // "At once" and "watch" ask for a start by itself.
  const once = take(/\b(?:at once|right away|immediately|straight ?away|instantly|as (?:it|they) (?:happens?|comes?|appears?|breaks?)(?: (?:in|up|out))?|in real[- ]time|real[- ]time)\b/i, 'as soon as it comes');
  // The app cannot send mail or messages: it says so, and tells the person itself.
  const away: Word[] = [], cannot = (pattern: string, means: string, own: (match: RegExpExecArray) => number) => {
    const match = take(pattern, means);
    if (match) { const from = match.index + own(match); away.push(...reader.inside({ start: from, end: match.index + match[0].length })); }
    return match;
  };
  cannot(`\\b(?:by|via)\\s+${CHANNEL}\\b(?!\\s+(?:from|about)\\b)|(?<=\\b(?:send|post|forward|share|deliver)\\b[^${GONE},;.]{0,60}\\s)to\\s+${CHANNEL}\\b`, 'where to send it', () => 0);
  const mailed = take(`\\b(?:e-?mail|mail|text|whatsapp|slack)\\s+(?:${ME}\\b(?!\\s+from\\b)|(?:it|them|this|these|the\\s+(?:reports?|results?|summary|list|answer))\\b(?:\\s+to\\s+${ME}\\b)?)`, 'Tell me');
  if (mailed) { away.push(...reader.inside({ start: mailed.index, end: mailed.index + mailed[0].length }).slice(0, 1)); step(mailed.index, 'tell-me'); }
  const post = take(`\\b(?:send|drop|shoot|write)\\s+${ME}\\s+an?\\s+(?:(?:quick|short)\\s+)*(?:e-?mail|mail|sms|text|(?:slack|whatsapp|text|telegram)\\s+message)\\b`, 'Tell me');
  if (post) { away.push(...reader.inside({ start: post.index, end: post.index + post[0].length }).slice(2)); step(post.index, 'tell-me'); }
  const sent = take(`\\b(?:send|forward|deliver|bring)\\s+(?:(?:it|them|this|these|the\\s+(?:reports?|results?|summary|list|answer))\\s+(?:over\\s+)?to\\s+${ME}|${ME}\\s+(?:it|them))\\b`, 'Tell me');
  if (sent) step(sent.index, 'tell-me');
  const TELL = `(?:(?:please\\s+)?(?:tell|notify|alert|ping|warn|inform|remind)\\s+${ME}\\b(?:\\s+about\\s+(?:it|them|this|that)\\b)?|let\\s+${ME}\\s+know\\b(?:\\s+about\\s+(?:it|them)\\b)?|keep\\s+${ME}\\s+(?:posted|updated|informed|up to date)\\b|(?:send|show|give)\\s+(?:${ME}\\s+)?(?:a|an)\\s+(?:short\\s+|quick\\s+|push\\s+)*(?:message|notification|alert|note|heads[- ]up|ping)\\b|message\\s+me\\b|i\\s+(?:want|need|would like|['’]?d like)\\s+to\\s+(?:know|hear)\\b)`;
  const posted = find(`\\bkeep\\s+${ME}\\s+(?:posted|updated|informed|up to date)\\b`), tell = take(TELL, 'Tell me');
  if (tell) step(tell.index, 'tell-me');
  const eye = take(/\b(?:keep an eye (?:on|out for)|keep watching|watch out for|watch for|look out for)\b/i, 'as soon as it comes') || take(/(?:^\s*|\b(?:and|to|please|then)\s+|[,;.]\s*)(?:monitor|watch|follow|track)\b(?!\s+(?:it|them|list)\b)/i, 'as soon as it comes');
  const { when: starts, topic: clause, byHand, moves, tells } = readWhen(reader, now);
  if (tells !== undefined) step(tells, 'tell-me');
  let when = starts;
  const hours = readRecency(reader);
  const countMatch = reader.take(new RegExp(`\\b(?:the\\s+)?(?:top|first|best|latest|newest|only|max|at most|up to)?\\s*${NUM.replace('|a|an|one', '')}\\s+(?=(?:(?:newest|latest|recent|top|biggest|best|new|main)\\s+)*(?:stories|articles|headlines|news|results|records|items|stocks|names)\\b)`, 'i'), MANY);
  const count = countMatch ? [5, 10, 20, 40].find(choice => toNumber(countMatch[1]) <= choice) ?? 40 : null;
  const tomorrow = when.kind === 'hand' && !byHand ? take(`\\b(?:tomorrow|next (?:week|month|\\w+day))\\b(?:\\s+(?:morning|afternoon|evening|night))?(?:\\s+${CLOCK})?`, ONE_DAY) : null;

  // Memory as a source: "find Balboa in memory", "what do I know about Balboa".
  const memory = find(`\\b(?:(?:read|find|get|search|look|collect|use|take|pull|gather|check)\\b[^${GONE}]{0,60}?\\b(?:from|in|through|up in)\\s+(?:my\\s+)?(?:unified\\s+)?(?:my\\s+)?memory|what (?:do )?(?:i|we) (?:already )?(?:know|have|saved|keep|kept)|(?:my|our) (?:saved )?(?:records|notes|items)|(?:search|read|check)\\s+(?:my\\s+)?(?:unified\\s+)?memory|(?<=^\\s*)(?:my\\s+|unified\\s+)*memory(?=\\s*$))\\b`);
  if (memory) {
    const end = memory.index + memory[0].length, inside = trimmed(reader.inside({ start: memory.index, end }).filter(word => !/^(?:records?|everything|notes|items?|unified|memory|my|through|up|already|saved|kept|have|what)$/i.test(word.said)), true);
    const about = after(reader, 'about|on|regarding|for|mentioning', end), words = subject(about.length ? about : inside);
    for (const word of reader.inside({ start: memory.index, end })) word.used = true;
    reader.found.push({ start: memory.index, end, means: 'Read from Memory' });
    reader.rest = `${rest().slice(0, memory.index)}${rest().slice(memory.index, end).replace(/\S/g, GONE)}${rest().slice(end)}`;
    step(memory.index, 'read-memory', { words: clip(choices(words), 200), ...(count ? { count } : {}) });
  }

  const language = /\btranslate\b/i.test(rest()) ? take(/\b(?:in)?to\s+(english|spanish|french|german|italian|portuguese|chinese|japanese|arabic|russian|ukrainian|korean|hindi|dutch|polish|turkish|hebrew|persian|farsi|swedish|greek|czech|vietnamese|indonesian|thai)\b/i, 'the language') : null;
  // News with its subject: "news about X". It goes before the other work, so a word of the subject is never read as work.
  const NEWS = `(?:${LOOK}(?:(?:the|all|any|some|me|my)\\s+)*${FRESH}(?:(?:world\\s+)?news(?:\\s+(?:stories|articles|reports|coverage))?|stories|story|articles?|headlines?|coverage|press reports|(?:latest|new)\\s+on|what(?:['’]?s| is) (?:happening|new|going on)|what (?:has )?happened|updates?))`;
  const lead = 'about|on|regarding|concerning|for|covering|mentioning|in|of|from|with|around';
  const newsAbout = find(`(?<![\\p{L}])(?:${NEWS}\\s+(?:${lead})|${LOOK}(?:(?:the|all|any|some)\\s+)*(?:anything|something|everything|info(?:rmation)?|stuff|more)\\s+(?:new\\s+)?(?:about|on|regarding))\\s+(?!(?<=\\b(?:in|on|with|to|as)\\s+)(?:a|an|my|the)\\s+${ADJ}${OUT}\\b)(?=\\S)`.replace('(?<![\\p{L}])', '\\b'));
  let news: { at: number; words: string; lead: string } | null = null;
  if (newsAbout) {
    const end = newsAbout.index + newsAbout[0].length, words = after(reader, lead, Math.max(0, newsAbout.index + newsAbout[0].trimEnd().lastIndexOf(' ')));
    // "News about digest of climate": the digest is what to make, and climate is the subject.
    let about = words.filter(word => word.start >= end - 1);
    const lone = about.findIndex(word => !SMALL.has(word.said.toLowerCase())), form = lone >= 0 && /^(?:digest|round-?up)$/i.test(about[lone].said) && /^(?:of|on|about)$/i.test(about[lone + 1]?.said || '') && about.length > lone + 2 ? about.slice(lone, lone + 2) : null;
    if (form) about = about.slice(lone + 2);
    const own = subject(about);
    if (form && own) { step(form[0].start, 'report', { by: 'outline', title: own }); reader.use(spanOf(form), 'Write a report'); }
    if (own) { news = { at: newsAbout.index, words: own, lead: /\b(?:in|of|from|around)$/i.exec(newsAbout[0].trim())?.[0] || '' }; reader.use({ start: newsAbout.index, end }, 'Find news'); }
  }

  // Where the result goes.
  const line = take(`\\b(?:(?:add|put|save|keep|place|collect|show|see|${MAKE})\\s+(?:${ME}\\s+)?(?:${IT}\\s+)?(?:(?:on|to|in|into|as)\\s+)?)?(?:(?:in|on|to|into|as)\\s+)?${ART}${ADJ}(?:time ?line|chronology)(?:\\s+(?:of|with|from)\\s+${IT}\\b)?`, 'Add to a timeline')
    || take(`\\b(?:(?:put|sort|order|keep|arrange|list|show|organi[sz]e|give|have|get)\\s+(?:${ME}\\s+)?(?:${IT}\\s+)?)(?:(?:sorted|ordered)\\s+)?(?:(?:in|by|on)\\s+)?(?:(?:the|a)\\s+)?(?:(?:right|correct|proper)\\s+)?(?:time order|order(?:ed)? (?:of|by|in) (?:time|date)|chronological(?:ly)?(?: order)?|date order|order|date|time)\\b|\\b(?:in )?(?:order of (?:time|date)|time order|date order|chronological order)\\b|\\bchronologically\\b|\\b(?:sorted )?by (?:date|time)\\b`, 'Add to a timeline');
  if (line) { const old = take(/\b(?:the )?(?:oldest|earliest) first\b|\bfrom old to new\b/i, 'the order'); if (!old) take(/\b(?:the )?(?:newest|latest) first\b/i, 'the order'); step(line.index, 'timeline', old ? { order: 'oldest' } : {}); }
  const map = take(`\\b(?:(?:show|put|pin|place|mark|see|display|plot|draw|add)\\s+(?:${ME}\\s+)?(?:${IT}\\s+)?)?(?:on|to|in)\\s+(?:(?:the|a|my)\\s+)?(?:world\\s+)?map\\b|\\bmap\\s+${IT}\\b|\\b${MAKE}\\s+(?:${ME}\\s+)?(?:a|the)\\s+(?:world\\s+)?map(?:\\s+of)?\\b|\\bshow\\s+(?:${ME}\\s+)?where\\b(?:\\s+(?:it|they|this|these|that)\\b)?(?:\\s+(?:is|are|happened|happens?)\\b)?|^\\s*(?:world\\s+)?map\\s*$`, 'Show on the map');
  if (map) step(map.index, 'show-map');
  const FILE = '(?:csv|excel|spreadsheet|table)', file = take(`\\b(?:(?:save|export|download|store|put|${MAKE})\\s+(?:${ME}\\s+)?(?:${IT}\\s+)?)?(?:(?:as|to|in|into)\\s+)?(?:(?:a|an|the|my|unified)\\s+)*(?:${FILE}(?:\\s+(?:files?|sheet))?|(?:text|markdown|word)\\s+files?)\\b|\\b(?:save|export|download|store|put|write|make|give|create)\\b(?:(?!\\b(?:and|then)\\b)[^${GONE},;.]){0,40}?\\b(?:(?:as|to|in|into)\\s+)?(?:(?:a|an|the|my|unified)\\s+)*files?\\b|\\b(?:export|download)\\s+${IT}\\b`, 'Save a file');
  if (file) step(file.index, 'save-file', { format: new RegExp(FILE, 'i').test(file[0]) ? 'csv' : 'md' });
  const save = take(`\\b(?:save|keep|store|add|put|remember|file)\\b(?!\\s+only)(?:(?!\\b(?:map|time ?line|and|then)\\b)[^${GONE},;.]){0,60}?\\bmemory\\b(?!\\s+(?:chips?|cards?|prices?|makers?|sticks?))|\\b(?:to|in|into)\\s+(?:unified\\s+)?memory\\b|\\b(?:save|remember|store)\\s+${IT}(?!\\s+(?:as|to|in|into)\\b)(?=[\\s,;.]|$)`, 'Save to Memory');
  if (save) step(save.index, 'save-memory', /\b(?:all|everything)\b/i.test(save[0]) ? { what: 'all' } : {});

  // Work on the results.
  const names = take(`\\b(?:(?:pull out|pull|extract|list|find|show|get|give|collect|name|note)\\s+(?:${ME}\\s+)?(?:out\\s+)?)?(?:(?:the|all|all the)\\s+)?(?:people|persons|names|organi[sz]ations|companies|places|locations|entit(?:y|ies))(?:\\s*(?:,|and|&)\\s*(?:and\\s+)?(?:the\\s+)?(?:people|persons|names|organi[sz]ations|companies|places|locations))+\\b(?:\\s+(?:mentioned|named|involved|(?:in|from)\\s+${IT}))?|\\b(?:pull out|pull|extract|list|find|show|get|give|collect|name|note)\\s+(?:${ME}\\s+)?(?:out\\s+)?(?:(?:the|all|all the)\\s+)?(?:people|persons|names|organi[sz]ations|companies|places|locations|entit(?:y|ies))\\b(?:\\s+(?:mentioned|named|involved|who are (?:named|mentioned)|(?:in|from)\\s+${IT}))?|\\b(?:the\\s+)?(?:people|persons|names|organi[sz]ations|companies|places|locations)\\s+(?:mentioned|named|involved|(?:in|from)\\s+${IT})\\b|\\bwho(?:['’]?s| is| are)?\\s+(?:mentioned|named|involved)\\b(?:\\s+in\\s+${IT})?`, 'Pull out people and places');
  if (names) step(names.index, 'people-places', { what: / and |&|,|entit|\bnames\b/i.test(names[0]) ? 'all' : /organi|compan/i.test(names[0]) ? 'organization' : /place|location/i.test(names[0]) ? 'place' : 'person', ...(count ? { count } : {}) });
  const without = take(`\\b(?:(?:and\\s+|but\\s+)?(?:ignore|leave out|skip|exclude|except(?: for)?|but not|drop)|without)\\s+(?:(?:the\\s+)?(?:ones?|stories|articles|news|results|anything|any|all|those)\\s+)?(?:(?:about|on|with|mentioning|that mention)\\s+)?(?!(?:a |an |any )?(?:model|ai)\\b)(?=\\S)`, 'Leave out');
  const left = without ? subject(after(reader, '', without.index + without[0].length - 1).length ? after(reader, '', without.index + without[0].length - 1) : trimmed(reader.inside({ start: without.index + without[0].length, end: rest().slice(without.index + without[0].length).search(new RegExp(`[${GONE},;.]|$`)) + without.index + without[0].length })), 'words to leave out') : '';
  if (without && !left) reader.giveBack('Leave out');
  const keep = take(`\\b(?:keep only|only keep|only (?:the (?:ones|stories)|those|use|stories|show|ones|if)|just the ones|filter(?: for| to| out| by)?|drop (?:the ones|those) (?:without|not))\\b(?:\\s+(?:the\\s+)?(?:ones?|stories|articles|results|news|items|those))?`, 'Keep only');
  if (keep) {
    const end = keep.index + keep[0].length, about = after(reader, 'about|on|mentioning|(?:that|which) (?:mention|are about|say|contain|have|has)|with|for|containing|in|from', end - 1), words = subject(about.length ? about : trimmed(reader.inside({ start: end, end: end + rest().slice(end).search(new RegExp(`[${GONE},;.]|$`)) })));
    step(keep.index, 'keep-only', { words, ...(!words && hours ? { hours } : {}) });
  }

  // Stocks. A ticker needs a market word, a move or a $ sign, so "AI" or "US" is never read as one.
  const unusual = take(UNUSUAL, 'Find unusual trading'), market = unusual ? null : find(`\\b(?:${LOOK}(?:(?:the|my|on my|of my|price of|prices of)\\s+)*)?${MARKET}\\b`), moved = MOVED.exec(rest());
  const cash = [...rest().matchAll(/\$([A-Z]{1,5}(?:\.[A-Z])?)\b/gi)].map(match => ({ symbol: match[1].toUpperCase(), start: match.index, end: match.index + match[0].length }));
  const written = [...rest().matchAll(/(?<![\w$])([\p{L}]{2,10}(?:\.[A-Z])?)(?![\p{L}\p{N}])/gu)].flatMap(match => { const symbol = SYMBOLS[match[1].toLowerCase()] || (/^[A-Z]{2,5}(?:\.[A-Z])?$/.test(match[1]) && !NOT_SYMBOLS.has(match[1]) ? match[1] : ''); return symbol && match[1].toLowerCase() !== 'target' ? [{ symbol, start: match.index, end: match.index + match[0].length }] : []; });
  const tickers = (eye || /\bcheck\b/i.test(reader.sentence)) && !new RegExp(`\\b${NOUN}\\b`, 'i').test(reader.sentence) && written.some(item => TICKERS.has(rest().slice(item.start, item.end)));
  const named = Boolean(unusual || market || cash.length || written.length || /\b(?:movers|gainers|losers)\b/i.test(rest())), most = !unusual && named ? take(MOST, 'the largest move first') : null;
  if (unusual || market || cash.length || most || (written.length && (moved || moves || tickers || (tells !== undefined && !news)))) {
    const chosen = [...cash, ...written].sort((a, b) => a.start - b.start), symbols = [...new Set(chosen.map(item => item.symbol))].slice(0, 20).join(', ');
    const sort = !most ? '' : /gain|ris|rose|climb|jump|winner|\bup\b/i.test(most[0]) ? 'up' : /los|fall|fell|drop|sank|worst|\bdown\b/i.test(most[0]) ? 'down' : 'moved';
    step(unusual?.index ?? market?.index ?? most?.index ?? chosen[0].start, unusual ? 'unusual-trading' : 'check-stocks', { symbols, ...(unusual ? (count ? { count } : {}) : { ...(moved ? { moved: Math.min(50, Number(moved[1])) } : moves ? { moved: 2 } : {}), ...(sort ? { sort } : {}) }) });
    if (market) reader.use({ start: market.index, end: market.index + market[0].length }, 'Check stocks');
    if (moved && !unusual) reader.use({ start: moved.index, end: moved.index + moved[0].length }, 'only those that moved');
    for (const item of chosen) reader.use(item, 'the stock');
    take(`\\b(?:in|on|of|for)\\s+(?:my\\s+)?${MARKET}\\b`, 'the stocks');
    take(`\\b(?:like|such as|for example|for instance|including|especially|mainly)\\b(?=\\s*${GONE})`, 'the stock');
  }
  // Connected apps.
  const apps = take(`\\b(?:${LOOK}(?:(?:my|the|all|any|all my)\\s+)*)?(?:(?:my\\s+)?(?:connected|external|linked) apps?|my\\s+apps?|(?:(?:a|an|my|any|all|the)\\s+)*${MAIL}(?:(?:\\s*,\\s*|\\s+(?:(?:and|or)\\s+)?)(?:my\\s+)?${MAIL})*)\\b(?:\\s+from\\s+(?:my\\s+)?(?:connected\\s+)?(?:apps?|gmail|slack|discord|teams|telegram|outlook)\\b)?`, 'Read connected apps');
  if (apps) {
    const words = subject(after(reader, 'about|from|with|mentioning|regarding', apps.index + apps[0].length - 1)).replace(new RegExp(`\\s+${COMES}$`, 'i'), '');
    step(apps.index, 'read-apps', { ...(hours ? { hours } : {}), ...(/\bimportant|urgent\b/i.test(apps[0]) || take(/\b(?:only\s+)?(?:the\s+)?(?:important|urgent)\s+(?:ones|items|things)\b/i, 'important items') ? { level: 'important' } : {}), ...(count ? { count } : {}), ...(words ? { words: choices(words) } : {}) });
    take(`(?<=${GONE}\\s*)${COMES}\\b`, 'when it comes');
  }

  // Questions and work for a model.
  const research = find('\\b(?:research(?:es)?|investigate|look into|dig into|find out)(?:\\s+(?:about|on))?\\b') || (!news ? find(`(?:^\\s*|[,;.]\\s*|\\band\\s+)(?=(?:who|why|how|where|which|whose|what)\\b(?!['’]?s? (?:happening|new|going on)\\b)(?!\\s+happened\\b)\\s+\\S)`) : null);
  if (research && !(research[0].trim() === '' && has('people-places') && !hits.length)) {
    const from = research.index + research[0].length, tail = new RegExp(`^\\s*([^${GONE}]+?)${STOP}`, 'i').exec(rest().slice(from)), asked = ended(tail ? reader.inside({ start: from, end: from + tail[0].length }) : []);
    // "Why did oil prices fall yesterday": the day belongs to the question.
    const day = asked.length ? reader.found.find(item => item.means === RECENT && item.start > asked.at(-1)!.end && !rest().slice(asked.at(-1)!.end, item.start).trim()) : undefined;
    if (day) reader.giveBack(RECENT);
    const words = day ? reader.inside({ start: asked[0].start, end: day.end }) : asked, own = reader.own(words);
    // "Which stocks fell the most" is answered by the prices: no question is left.
    const answered = !/\p{L}{4}/u.test(research[0]) && has('check-stocks', 'unusual-trading') && words.every(word => SMALL.has(word.said.toLowerCase()));
    const vague = !own || VAGUE.test(own) || /^(?:it|this|them|these|the (?:story|stories|results?|news))$/i.test(own);
    if (!vague && !answered) reader.use(spanOf(words), 'the question');
    else for (const word of words) word.used = true;
    if (/\p{L}/u.test(research[0]) && !/^\W*and\W*$/i.test(research[0])) reader.use({ start: research.index, end: from }, 'Research a question');
    if (!answered) step(research.index, 'research', { question: vague ? '' : clip(own, 2_000) });
  }
  const summary = take(`\\b(?:${MAKE}\\s+(?:${ME}\\s+)?(?:${IT}\\s+(?:in(?:to)?|as)\\s+)?)?(?:(?:in|into|as|with)\\s+)?${ART}${ADJ}(?:summary|summaries|overview|recap|tl;?dr)\\b(?:\\s+of\\s+${IT}\\b)?`, 'Ask an AI model');
  if (summary) step(summary.index, 'ask-model');
  const ask = summary ? null : find('\\b(summari[sz]e|compare|explain|translate|rewrite|classify|rank|score|(?:ask|have|let|tell|use) (?:a|an|the|my)?\\s*(?:ai\\s+)?(?:model|ai|codex|assistant)(?:\\s+to)?)\\b');
  if (ask) {
    const from = ask.index + ask[0].length, tail = new RegExp(`^([^${GONE}]*?)${STOP}`, 'i').exec(rest().slice(from)), words = ended(tail ? reader.inside({ start: from, end: from + tail[0].length }) : []), own = reader.own(words), direct = /^(?:ask|have|let|tell|use)/i.test(ask[1]);
    const alone = own.toLowerCase(), one = !/\s/.test(alone);
    const task = clip(direct ? (one ? (SMALL.has(alone) || !alone ? 'summarize the results in a few plain sentences' : `${own} the results`) : own) : `${ask[1].toLowerCase()} ${!own || VAGUE.test(own) ? 'the results' : own}${language ? ` to ${language[1][0].toUpperCase()}${language[1].slice(1).toLowerCase()}` : ''}`, 2_000);
    step(ask.index, 'ask-model', { task });
    reader.use({ start: ask.index, end: words.length ? words.at(-1)!.end : from }, 'Ask an AI model');
  }

  // A report, with its own subject when the sentence gives one.
  const plain = take(/\b(?:without|no|not? (?:using|with))\s+(?:(?:a|an|any)\s+)?(?:ai\s+)?(?:model|ai)\b/i, 'without an AI model');
  const report = take(`\\b(?:(?:${MAKE}|save|put)\\s+(?:${ME}\\s+)?(?:${IT}\\s+)?)?(?:(?:in|into|as|to|with)\\s+)?${ART}${ADJ}${PAPER}\\b(?:\\s+(?:of|on|about|with|from)\\s+(?:${IT}|that)\\b)?`, 'Write a report');
  if (report) {
    const about = /^\s+(?:about|on|of|regarding|for)\s+(?!me\b|us\b)/i.exec(rest().slice(report.index + report[0].length)), title = about ? clip(subject(after(reader, 'about|on|of|regarding|for', report.index + report[0].length)), 200) : '';
    const outline = Boolean(plain) || /\blists?\b|digest/i.test(report[0]), short = /\b(?:short|brief|quick|small|little|one-page)\b/i.test(report[0]);
    step(report.index, 'report', { by: outline ? 'outline' : 'model', ...(title ? { title } : {}), ...(short && !outline ? { ask: 'what happened, what is confirmed and what to watch, in a few short paragraphs' } : {}) });
  } else if (plain) reader.giveBack('without an AI model');

  // News without "about": "taiwan chip story", "get Boeing news". The topic is what is left.
  const bare = news ? null : take(`\\b${NEWS}\\b(?!\\s+(?:agency|agencies))`, 'Find news');
  if (news) {
    // "Electric car news in Europe": the words right before "news" name the subject too.
    const at = reader.words.findIndex(word => word.start >= news.at);
    let from = at;
    if (at > 0 && !SMALL.has(reader.words[at].said.toLowerCase())) while (from > 0 && !reader.words[from - 1].used && !/[,;.!?]/.test(reader.sentence.slice(reader.words[from - 1].to, reader.words[from].from))) from -= 1;
    const before = trimmed(reader.words.slice(from, Math.max(from, at)), true), alone = before.length === 1 && CANNOT.test(before[0].said);
    if (before.length && !alone && before.some(word => !SMALL.has(word.said.toLowerCase()))) { news.words = [reader.subject(before), news.lead, news.words].filter(Boolean).join(' '); reader.use(spanOf(before), 'the subject'); }
    step(news.at, 'find-news', { words: news.words });
  }
  else if (clause) step(-1, 'find-news', { words: reader.subject(clause) });
  else if (bare) step(bare.index, 'find-news', { words: '' });

  // "At once" and "watch" never end in something that the person starts by hand.
  if (when.kind === 'hand' && !byHand && (once || eye || posted)) {
    const found = hit('find-news');
    if (found || !hits.some(item => GETS.includes(item.kind))) { when = found?.settings.words ? storyOf(String(found.settings.words)) : { kind: 'story', words: [], match: 'any', topics: [] }; if (found) hits.splice(hits.indexOf(found), 1); }
    else when = { kind: 'every', minutes: has('read-apps') ? 15 : 30 };
  }

  // --- What is left is the topic. ---
  const runs = () => {
    const found: Word[][] = [];
    let run: Word[] = [];
    for (const [index, word] of reader.words.entries()) {
      const before = reader.words[index - 1], gap = before ? reader.sentence.slice(before.to, word.from) : '';
      if (word.used || /[;.!?]/.test(gap)) { found.push(run); run = []; }
      if (!word.used) run.push(word);
    }
    return [...found, run].map(words => trimmed(words, true)).filter(words => words.length && words.some(word => !SMALL.has(word.said.toLowerCase())));
  };
  /** The words right beside "news" or "story", else the longest piece that is left. */
  const topic = () => {
    const left = runs(), place = (word: Word | undefined) => Boolean(bare && word && word.start >= bare.index && word.start < bare.index + bare[0].length), at = (word: Word) => reader.words.indexOf(word);
    // "Storm news Florida": both sides name the topic.
    const near = left.filter(words => place(reader.words[at(words.at(-1)!) + 1]) || place(reader.words[at(words[0]) - 1])), best = near.length ? near : [...left].sort((a, b) => b.length - a.length).slice(0, 1);
    return best.map(words => subject(words)).filter(Boolean).join(' ');
  };
  const found = hit('find-news'), records = hit('read-memory'), question = hit('research'), paper = hit('report'), bySelf = when.kind === 'story' || when.kind === 'alert';
  // An unknown company beside "stock" is a question, not a topic of its own.
  const stockless = has('check-stocks', 'unusual-trading') && !hit('check-stocks')?.settings.symbols && !hit('unusual-trading')?.settings.symbols && !/\b(?:watch ?list|portfolio|my stocks)\b/i.test(reader.sentence);
  if (when.kind === 'story' && !when.words.length) {
    // The report's or the search's own subject says which stories.
    const words = String(found?.settings.words || paper?.settings.title || '') || topic();
    if (words) when = storyOf(words);
  } else if (found && !found.settings.words) found.settings.words = String(paper?.settings.title || '') || topic();
  else if (records && !records.settings.words) records.settings.words = topic();
  else if (question && !question.settings.question && !hits.some(item => GETS.includes(item.kind))) question.settings.question = topic();
  else if (!hits.some(item => GETS.includes(item.kind) || item.kind === 'research') && !bySelf) {
    const refused = !hits.length && /^\W*(?:please\s+|can you\s+|could you\s+|i want (?:you )?to\s+)?(?:make|do|help|fix|improve|change|delete|buy|sell|book|call|play|turn|order|pay)\b/i.test(reader.sentence);
    const words = String(paper?.settings.title || '') || (refused ? '' : topic());
    if (words) hits.push({ at: -1, kind: 'find-news', settings: { words } });
  }
  // A story that starts it is its own source: a search beside it needs a subject of its own.
  if (bySelf && found && (!found.settings.words || (when.kind === 'story' && when.words.join(' ') === splitWords(String(found.settings.words)).join(' ')))) hits.splice(hits.indexOf(found), 1);
  const search = hit('find-news');
  if (search) search.settings = { ...search.settings, words: clip(choices(/^compare\b/i.test(String(hit('ask-model')?.settings.task || '')) ? String(search.settings.words || '').replace(/\s+and\s+/gi, ', ') : String(search.settings.words || '')), 200), ...(hours ? { hours } : {}), ...(count ? { count } : {}) };
  // "Keep only the last 24 hours" is what the search does already.
  const kept = hit('keep-only');
  if (kept && search && !kept.settings.words) hits.splice(hits.indexOf(kept), 1);
  if (left) { if (search) search.settings.without = clip(choices(left), 200); else if (hit('keep-only')) hit('keep-only')!.settings.without = left; else step(without!.index, 'keep-only', { words: '', without: clip(choices(left), 200) }); }
  // "Tell me when …" with nothing else to do still tells.
  if (!hits.length && when.kind !== 'hand') step(0, 'tell-me');
  // A limit that no step can use is not used, and says so.
  if (tomorrow) reader.giveBack(ONE_DAY);
  // Prices are the prices of today.
  if (hours && !hits.some(item => item.settings.hours === hours) && !(hours === 24 && has('check-stocks'))) reader.giveBack(RECENT);
  if (count && !hits.some(item => item.settings.count === count)) reader.giveBack(MANY);

  // In the order of the sentence, but what gathers comes before what uses it, and a message comes last.
  const group = (kind: StepKindId) => kind === 'tell-me' ? 3 : ({ get: 0, work: 1, give: 2 })[stepKind(kind).group];
  const steps: FlowStep[] = hits.sort((a, b) => group(a.kind) - group(b.kind) || a.at - b.at).slice(0, FLOW_LIMITS.steps).map(item => makeStep(item.kind, item.settings));
  const flow = makeFlow({ steps, when }, now), asks: FlowDraft['asks'] = [], time = whenProblem(when);
  if (!steps.length) asks.push({ ask: 'What should it do? For example: find news about a topic, or check my watchlist.' });
  if (time) asks.push({ ask: time });
  if (tomorrow) asks.push({ ask: 'It can start every day or on chosen days, not on one single day. When should it run?' });
  else if (when.kind === 'hand' && !byHand && /\b(?:every|each)\s+\S/i.test(rest())) asks.push({ ask: 'When should it run? Choose a time, a new story or an alert.' });
  if (when.kind === 'alert' && when.ruleName) asks.push({ ask: `Which alert do you mean by “${when.ruleName}”?` });
  if (stepsWithoutInput(flow).length) asks.push({ stepId: steps[0].id, ask: 'What should it work on? Say what to find first, for example news about a topic.' });
  for (const word of away) word.used = false;
  const unused = runs().map(words => reader.own(words)).join(' ');
  if (stockless && unused) asks.push({ stepId: steps.find(item => item.kind === 'check-stocks' || item.kind === 'unusual-trading')!.id, control: 'symbols', ask: `Which stock is “${unused}”? Write its symbol. Without one, it looks at your watchlist.` });
  asks.push(...flowBlanks({ steps }));
  const understood = reader.found.sort((a, b) => a.start - b.start).map(item => ({ words: reader.own(reader.inside(item)), means: item.means })).filter(item => item.words);
  return { flow, understood, unused, asks };
}
