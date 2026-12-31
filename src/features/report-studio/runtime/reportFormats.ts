import { z } from 'zod';

/** Report Studio as a newsroom (news program pass 3, 4 Dec 2026). A report has a format (what kind of piece it is) and a
 * voice (how it is written). Formats and voices change structure and tone only: every one of them is bound by the same
 * accuracy rule, which the operator cannot edit away. */

export const REPORT_ACCURACY_RULE = 'ACCURACY RULE (always applies, whatever the format or voice): state only what the cited sources support; give each figure, date and quotation with its source; keep source observations, your inference and open questions visibly distinct; never invent quotes, numbers, people, places or events; say plainly what is unknown or disputed. Tone may change; facts may not. An opinion is labelled as opinion and rests on the cited facts.';

export const REPORT_FORMATS = [
  { id: 'report', label: 'Research report', hint: 'Sections, chronology, visuals and limits',
    prompt: '' },
  { id: 'breaking', label: 'Breaking post', hint: 'One short post: what happened, where, when, source',
    prompt: 'FORMAT: a breaking-news post. Start with "# " and a short headline, then at most three short sentences: what happened, where and when, and who reports it. Name the source in the text. No sections, no table, no visual unless one source photo is inspected and usable. Under 280 characters of body text when the facts allow.' },
  { id: 'news', label: 'News story', hint: 'Inverted pyramid: the most important facts first',
    prompt: 'FORMAT: a news story in inverted-pyramid order. Start with "# " and a headline, then a lede sentence with who, what, where and when, then the most important supporting facts, then context and background, then reactions with attribution. Short paragraphs, no section headings unless the story is long. 400 to 800 words.' },
  { id: 'live', label: 'Live update', hint: 'Timestamped entries, newest first',
    prompt: 'FORMAT: a live-update page. Start with "# " and a headline and one summary sentence, then "## Latest" with timestamped entries, newest first, each 1 to 3 sentences with its source and the time the source gives (never an invented time). Mark what is confirmed and what is still being reported.' },
  { id: 'explainer', label: 'Explainer', hint: 'What it is, why it matters, what comes next',
    prompt: 'FORMAT: an explainer for a general reader. Start with "# " and a headline, then ## sections such as "What happened", "Why it matters", "What we know", "What we do not know" and "What comes next". Define terms plainly. A simple chronology or comparison visual only when it helps.' },
  { id: 'analysis', label: 'Analysis', hint: 'A thesis, the evidence, the counter-case',
    prompt: 'FORMAT: an analysis. Start with "# " and a headline, then a one-paragraph thesis, the evidence for it, the strongest counter-evidence, the conditions that would prove it wrong, and what to watch next. Label inference as inference.' },
  { id: 'company-brief', label: 'Company brief', hint: 'Business, results, valuation, dates, risks',
    prompt: 'FORMAT: a company brief for an investor. Start with "# " and the company name with its ticker, then ## sections: "The business" (what it sells and where, two or three sentences), "Latest results" (each figure with its period and its filing or release date), "Valuation and peers" (only multiples a source states, each with its date and provider), "Upcoming dates" (provider-dated earnings and events; mark estimates), "Risks" and "What would change the view". A table only for stated figures. Keep company statements, provider data and inference distinct.' },
  { id: 'memo', label: 'Decision memo', hint: 'Recommendation, reasons, evidence against, review date',
    prompt: 'FORMAT: a decision memo. Start with "# " and a title, then one "Recommendation:" sentence, then ## sections: "Why" (three to five reasons, each with its source), "Evidence against", "Risks and what would prove this wrong", "Open questions" and "Decision asked for". Give a review date only if the request states one. Under 700 words. Label inference as inference.' },
  { id: 'opinion', label: 'Opinion', hint: 'Labelled opinion, argued from cited facts',
    prompt: 'FORMAT: an opinion piece. The first line after the title must be "Opinion" on its own line, so a reader never mistakes it for news. Argue one clear position from the cited facts, address the best opposing view fairly, and keep every factual claim sourced.' },
] as const;
export type ReportFormatId = typeof REPORT_FORMATS[number]['id'];

export const REPORT_VOICES = [
  { id: 'neutral', label: 'Neutral and verified', prompt: 'VOICE: neutral, precise and restrained, in the manner of a wire service. Plain words, no adjectives that judge, attribution on every claim.' },
  { id: 'analyst', label: 'Analyst', prompt: 'VOICE: an experienced analyst. Clear and direct; explains mechanisms, numbers and trade-offs; separates what is measured from what is estimated.' },
  { id: 'opinionated', label: 'Opinionated', prompt: 'VOICE: a confident columnist with a clear point of view, stated as a view. Strong verbs, short sentences, but every fact sourced.' },
  { id: 'irreverent', label: 'Irreverent', prompt: 'VOICE: dry, witty and informal, never mocking victims or private people. Humour sits in the framing, never in the facts.' },
] as const;
export type ReportVoiceId = typeof REPORT_VOICES[number]['id'];

/** Each workflow step's prompt has a 1,600-character budget; an edited voice must fit beside the accuracy rule. */
export const REPORT_VOICE_PROMPT_MAX = 400;
export const reportStyleSchema = z.object({
  format: z.enum(REPORT_FORMATS.map(item => item.id) as [ReportFormatId, ...ReportFormatId[]]),
  voice: z.enum(REPORT_VOICES.map(item => item.id) as [ReportVoiceId, ...ReportVoiceId[]]),
}).strict();
export type ReportStyle = z.infer<typeof reportStyleSchema>;
export const DEFAULT_REPORT_STYLE: ReportStyle = { format: 'report', voice: 'neutral' };

export function reportFormat(id: string | undefined) { return REPORT_FORMATS.find(item => item.id === id) || REPORT_FORMATS[0]; }
export function reportVoice(id: string | undefined) { return REPORT_VOICES.find(item => item.id === id) || REPORT_VOICES[0]; }

/** The instructions a format and voice add to the report workflow: the format for the writing step, and the voice
 * with the accuracy rule for the verifying step. The accuracy rule always comes after the voice, so an edited voice
 * cannot override it. */
export function reportStyleInstructions(style: ReportStyle, voicePrompts: Partial<Record<ReportVoiceId, string>> = {}): { format: string; voiceAndRule: string } {
  const format = reportFormat(style.format), voice = reportVoice(style.voice);
  const edited = (voicePrompts[voice.id] || '').trim().slice(0, REPORT_VOICE_PROMPT_MAX);
  return { format: format.prompt, voiceAndRule: [edited ? `VOICE: ${edited.replace(/^VOICE:\s*/i, '')}` : voice.prompt, REPORT_ACCURACY_RULE].join(' ') };
}
