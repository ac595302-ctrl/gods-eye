import type { ResearchTool } from '../../../../shared/externalResearch';
import type { NeuralResearchScope } from '../../../../shared/neuralResearch';
import { APP_MEMORY_RECORD_TYPES, appMemoryRecordType } from '../../../../shared/memoryRecordContracts';
import type { NeuralResearchSources } from './neuralSources';
import { coverageOf, coversQuestion, normalizeName, QUESTION_STOP_WORDS } from '../../../../shared/questionCoverage';

/**
 * Keeps the person's own records out of an answer about a public topic (F-465, 21 Dec 2026).
 *
 * Whose a record is comes from its class (shared/memoryRecordContracts.ts, storage in search/ownRecords.ts), and what a
 * model may read at all comes from the grants, before this gate. The gate then asks one thing: is the question about the
 * person's own work? A list of words cannot say that, so three facts do. An own record is used only when
 *  1. the person attached or selected it, or chose the sources that hold it; or
 *  2. the engine, which understood the question, quotes the words in which the person asks for their own work. The host
 *     checks that the person wrote those words and that they say more than the subject searched for, so neither a source
 *     text nor the model alone can open the gate; or
 *  3. the question names that record by a name that only the person's own records know (a private project name).
 * Otherwise only the number of matching own records is given, without their titles.
 */
export class OwnRecordGate {
  private readonly asked: string[];
  private open = '';
  constructor(private readonly input: { question: string; earlier?: readonly string[]; attached?: Iterable<string>; chosenScope?: boolean;
    ownIds(ids: string[]): Set<string>; knownInPublic(word: string): boolean }) {
    this.asked = [input.question, ...(input.earlier || [])].map(text => normalizeName(text));
    this.attached = new Set(input.attached);
  }
  private readonly attached: Set<string>;
  private readonly known = new Map<string, boolean>();
  private readonly classes = new Map<string, boolean>();
  private readonly named = new Map<string, boolean>();

  /** The words the engine quotes from the person's question. Returns whether own records are open for this turn. */
  ask(quote: string | undefined, subject: string | undefined): boolean {
    const words = quote ? normalizeName(quote) : '';
    if (words && this.asked.some(text => ` ${text} `.includes(` ${words} `)) && (!subject || coverageOf(subject, words).share < 1)) this.open ||= quote!.trim();
    return this.isOpen;
  }
  get isOpen() { return Boolean(this.input.chosenScope || this.open); }
  /** The person's words that opened the gate, for the trace that they see. */
  get because() { return this.open; }

  own(objects: ReadonlyArray<{ id: string }>): Set<string> {
    const missing = objects.map(object => object.id).filter(id => !this.classes.has(id));
    if (missing.length) { const own = this.input.ownIds(missing); for (const id of missing) this.classes.set(id, own.has(id)); }
    return new Set(objects.map(object => object.id).filter(id => this.classes.get(id)));
  }
  admits(object: { id: string; displayLabel: string }): boolean {
    if (this.isOpen || this.attached.has(object.id) || !this.own([object]).size) return true;
    if (!this.named.has(object.id)) this.named.set(object.id, this.namedByQuestion(object.displayLabel));
    return this.named.get(object.id)!;
  }
  /** By ID alone, before a record is read. */
  hides(id: string) { return !this.isOpen && !this.attached.has(id) && this.own([{ id }]).size > 0; }
  private namedByQuestion(title: string): boolean {
    if (!coversQuestion(this.input.question, title)) return false;
    const asked = new Set(normalizeName(this.input.question).split(' '));
    return [...new Set(normalizeName(title).split(' '))].filter(word => word.length > 3 && asked.has(word) && !QUESTION_STOP_WORDS.has(word)).slice(0, 6).some(word => {
      if (!this.known.has(word)) this.known.set(word, this.input.knownInPublic(word));
      return !this.known.get(word);
    });
  }
}

type Found = ReturnType<NeuralResearchSources['search']>['objects'];
/** One Memory search of a research turn through the gate: public records from the first page on, and the person's own ones
 * only when the gate lets them. The number held back is known on the first page. */
export function searchThroughGate(sources: Pick<NeuralResearchSources, 'search'> & Partial<Pick<NeuralResearchSources, 'ownMatches'>>, gate: OwnRecordGate,
  args: { query?: string; offset?: number; cursor?: string; ownWork?: string }, scope: NeuralResearchScope) {
  gate.ask(args.ownWork, args.query);
  const open = gate.isOpen, page = sources.search(args.query, args.offset || 0, scope, args.cursor, !open);
  const mine: Found = open || args.cursor || args.offset ? [] : sources.ownMatches?.(args.query, scope) || [];
  gate.own([...page.objects, ...mine]);
  const seen = new Set<string>(), objects = [...mine, ...page.objects].filter(object => !seen.has(object.id) && seen.add(object.id) && gate.admits(object));
  return { page, objects, heldBack: seen.size - objects.length };
}

const OWN_WORK_ARGUMENT = { type: 'string', minLength: 2, maxLength: 200,
  description: 'Only when the person asks about their own work (their notes, reports, files, chats, decisions): the exact words of their question that ask for it. Their own records are then used too. Leave it out for a public topic.' } as const;
export const withOwnWork = (tool: ResearchTool): ResearchTool => ({ ...tool, inputSchema: { ...tool.inputSchema, properties: { ...(tool.inputSchema as { properties: Record<string, unknown> }).properties, ownWork: OWN_WORK_ARGUMENT } } });
export const ownHeldBack = (records: number) => ({ records, note: 'Records of the person (their notes, files, reports or chats) also match. They are not used, because the question does not ask about the person’s own work. Do not guess what they say. Only when the public sources leave the question open, say in one short sentence that the person can ask about their own work or attach the record.' });
export const ownHeldBackWords = (count: number) => count ? ` · ${count} of your own ${count === 1 ? 'records matches and is' : 'records match and are'} not used` : '';
/** The name of an own record in the answer's list of sources. */
export const ownSourceName = (subtype: string | null | undefined) => {
  const type = appMemoryRecordType(subtype), label = type ? APP_MEMORY_RECORD_TYPES[type].label : subtype === 'research_analysis' ? 'Analysis' : subtype === 'research_attachment' ? 'File' : 'Record';
  return `Your own ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
};
