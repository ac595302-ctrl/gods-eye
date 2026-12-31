/**
 * The words of a sentence, read with tolerance (22 Dec 2026). A person writes "evry mornig find nws abuot panama ports":
 * the rules read the known words that were meant, and everything shown or searched stays in the person's own words.
 *
 * Only words that the rules know are repaired, and only by one letter (two in a few long words). A real word that stands one
 * letter from a known one ("storm" and "story", "price" and "prize") is never changed, nor is a name with a capital.
 */
const KNOWN = `morning mornings evening evenings afternoon afternoons night nights every weekday weekdays weekend weekends daily weekly hourly minutes minute hours
monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays yesterday tomorrow today
story stories article articles headline headlines about report reports briefing summary summarize summarise overview timeline chronological memory watchlist portfolio
stock stocks shares prices price unusual trading volume message messages notification email emails connected research investigate compare translate explain
people places companies organization organizations names spreadsheet table notify alert alerts important latest newest results everything check search collect gather monitor follow track
whenever there order month comes appears published create extract without immediately source sources`.split(/\s+/);
/** Real words beside a known one. They keep their own meaning. */
const REAL = new Set(`mourning moaning ever very evenly dairy daisy dally weakly houris minuet minuets sundae
store stores stored storm storms stormy stork stony sorry storied article particle abort abbot abide apart resort resorts retort retorts repost reposts deport export import
summery sumer memoir watched stick sticks stack stacks stuck stocky stoke stoked smock smocks shock shocks socks stork storks shore shores shard shards shades shapes sharks shaves shared sharer spares scares stares snares
pride prides prime primes prince princes prize prizes prick pricks pricey priced pieces tracing treading traded trader traders volumes massage massages image mail
compares compared comparer translated translates explains explained people peoples placed palaces planes plates pluses plaza paces named nares nudes dames games tale tables tablet tabled cable
avert overt alerted cheek cheeks chick chuck checks searched searches starch collects collet gathers father rather followed follows hollow trace traces tract truck trucks trick tricks tracks trunk crack
these three their theme thereof theft wherever where older odder ordered orders border mouth moth months comet comets combs codes cores cones comas coves appear appeals create creates created crate crease
extracts sourced sauce later lates result resulted monitors monitored toddy toady tidy nothing importing imported latent earliest nearest coming homes games dimes tomes stared cheery light might place placer share abouts meanwhile publisher publishers researcher researchers researched investigator investigators instigate importance importantly timelines cremate sundry comer comers fellow fellows fallow immediate translator translators monitory evert emery tokay hurly namely watches notifications overviews messaged impotent averts shakes sharps peaces investigates summarized portfolios`.split(/\s+/));
/** Long words that people often write with two mistakes and that no other word is near to. */
const LONG = new Set('afternoon watchlist investigate spreadsheet important organizations notification wednesday saturday yesterday everything chronological immediately portfolio research timeline'.split(' '));
/** Mistakes that are too far, or too short, for the rule of one letter. */
const SLIPS: Record<string, string> = Object.fromEntries(`news:newz nwes nws enws newes nesw newss|when:wen whne wehn wheen whn hwen|every:evry evrey evey eveyr ervery evety evrery everry|every day:everyday evryday everday|every morning:everymorning
about:abot abuot baout bout abt aboutt|the:teh hte th|and:adn nad anf|find:fnd fidn fnid finde fing|tell:tel tlel tll|let:lte|know:knwo konw kno nkow|write:wirte wrte wriet wite rite wrtie|save:sav svae saev|send:sned sedn snd|show:shwo hsow sohw
check:chek cehck ckeck chk|search:serch saerch|stock:stok stcok sotck|stocks:stoks stcoks|story:stor sotry stoy sory|stories:storys storie|article:artical|articles:articals|today:tody tday 2day|tomorrow:tommorow tomorow tommorrow tmrw
wednesday:wensday wenesday wendsday wednsday wedensday wensdays|tuesday:teusday tusday|thursday:thirsday|saturday:saterday|summary:summery sumary|memory:memmry momery|map:mpa|file:fiel flie|last:lst lsat|past:pst|hours:hrs horus huors|hour:houre
morning:mornin mornig moring|alert:alrt aler|table:tabel tabl|list:lsit|report:rport reprot raport repotr|timeline:timline tiemline|notify:notfy notifiy|summarize:sumarise|unusual:unsual unusal|messages:mesages|message:mesage|people:ppl peple|chart:chrat
digest:digset disgest digets|which:wich whcih whihc wihch hwich|there:ther tehre thre theyre|compare:compair compaire|again:agian|keep:kep keeep|only:onyl olny|order:oder ordr|from:frm fom|with:wiht wih|times:tiems|time:tiem|comes:cmoes comse|new:nwe|week:wek weeek|each:eahc|places:plces|add:ad`.replace(/\n/g, '|').split('|').filter(Boolean).flatMap(line => { const [word, wrong] = line.split(':'); return wrong.trim().split(/\s+/).map(slip => [slip, word]); }));
const known = new Set(KNOWN), byLength = new Map<number, string[]>();
for (const word of KNOWN) byLength.set(word.length, [...(byLength.get(word.length) || []), word]);

/** How many letters are wrong, missing, extra or swapped; `most + 1` when more than `most`. */
function mistakes(a: string, b: string, most: number): number {
  let before: number[] = [], row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      let cost = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1);
      next.push(cost); least = Math.min(least, cost);
    }
    if (least > most) return most + 1;
    before = row; row = next;
  }
  return row[b.length];
}
/** The known word that was meant, or the word itself. */
export function meant(own: string, first = false): string {
  const word = own.toLowerCase();
  // A name keeps its letters: "Storey", "Reuters". A capital at the start of the sentence says nothing.
  if (!first && /^\p{Lu}\p{Ll}/u.test(own) && !known.has(word) && !/day$/i.test(own)) return own;
  if (Object.hasOwn(SLIPS, word)) return SLIPS[word];
  if (word.length < 5 || known.has(word) || REAL.has(word) || !/^\p{L}+$/u.test(word)) return own;
  let best = '', least = word.length >= 8 ? 3 : 2;
  for (let length = word.length - 2; length <= word.length + 2; length += 1) for (const candidate of byLength.get(length) || []) {
    const swapped = candidate[0] === word[1] && candidate[1] === word[0];
    if (candidate[0] !== word[0] && !swapped) continue;
    const most = word.length >= 8 && LONG.has(candidate) ? 2 : 1, wrong = mistakes(word, candidate, most);
    if (wrong <= most && (wrong < least || (wrong === least && candidate.endsWith('s') && word.endsWith('s') && !best.endsWith('s')))) { best = candidate; least = wrong; }
  }
  return best || own;
}

export type Word = { own: string; said: string; from: number; to: number; start: number; end: number; used: boolean };
export type Span = { start: number; end: number };
/** Marks a place whose words are used, so that no later rule reads them. */
export const GONE = '\u0001';
const WORD = /[\p{L}\p{N}$%][\p{L}\p{N}.:/%&'’?=#_~+-]*/gu;

/** A cursor over the sentence. Rules read `rest`; what they use is blanked in place, so a position always means the same. */
export class Reader {
  readonly words: Word[] = [];
  readonly found: (Span & { means: string })[] = [];
  readonly sentence: string;
  rest: string;
  constructor(sentence: string) {
    this.sentence = sentence.replaceAll(GONE, ' ').replace(/\s*\n\s*/g, '. ');
    // All capitals say nothing about names or symbols.
    const loud = /\p{Lu}{2}/u.test(this.sentence) && !/\p{Ll}/u.test(this.sentence);
    let text = ' ', last = 0;
    for (const match of this.sentence.matchAll(WORD)) {
      const own = /:\/\/|^www\./i.test(match[0]) ? match[0].replace(/[),.;!?:]+$/, '') : match[0].replace(/[?=#_~+.:'’/-]+$/, ''), said = meant(loud ? own.toLowerCase() : own, !this.words.length);
      if (!own) continue;
      text += this.sentence.slice(last, match.index);
      this.words.push({ own, said, from: match.index, to: match.index + own.length, start: text.length, end: text.length + said.length, used: false });
      text += said; last = match.index + own.length;
    }
    this.rest = `${text}${this.sentence.slice(last)} `;
  }
  inside(span: Span): Word[] { return this.words.filter(word => word.start >= span.start && word.end <= span.end); }
  /** The person's own words, with what stands between them. */
  own(words: readonly Word[]): string { return words.length ? this.sentence.slice(words[0].from, words.at(-1)!.to) : ''; }
  /** The same for a topic, with its small words as they were meant: "teh congo" is searched as "the congo". */
  subject(words: readonly Word[]): string { return words.map((word, index) => `${index ? this.sentence.slice(words[index - 1].to, word.from) : ''}${/^(?:the|and|about|from|with)$/.test(word.said) ? word.said : word.own}`).join(''); }
  /** These words decided something. */
  use(span: Span, means: string): void {
    const words = this.inside(span);
    for (const word of words) word.used = true;
    if (words.length) this.found.push({ start: words[0].start, end: words.at(-1)!.end, means });
    this.rest = this.rest.slice(0, span.start) + this.rest.slice(span.start, span.end).replace(/\S/g, GONE) + this.rest.slice(span.end);
  }
  take(pattern: RegExp, means: string): RegExpExecArray | null {
    const match = pattern.exec(this.rest);
    if (match) this.use({ start: match.index, end: match.index + match[0].length }, means);
    return match;
  }
  /** A rule read these words, but no step can use them: they count as not used. */
  giveBack(means: string): void {
    for (let index = this.found.length - 1; index >= 0; index -= 1) {
      const item = this.found[index];
      if (item.means !== means) continue;
      for (const word of this.inside(item)) word.used = false;
      this.found.splice(index, 1);
    }
  }
}
