/** What a record and the work on screen are both about, as links that Unified Memory keeps. */
export type RelatedSubjectKind = 'event' | 'person' | 'organization' | 'place' | 'topic';
export interface SharedSubject { kind: RelatedSubjectKind; names: string[] }

const WORDS: Record<RelatedSubjectKind, [one: string, several: string]> = { event: ['Same event', 'Same events'], person: ['Same person', 'Same people'], organization: ['Same organization', 'Same organizations'], place: ['Same place', 'Same places'], topic: ['Same topic', 'Same topics'] };
/** One short reason: the strongest thing the two share ("Same people: Dana Reyes, Ann Lee"). */
export function sharedReason(shared: readonly SharedSubject[]): string {
  const first = shared.find(subject => subject.names.length);
  if (!first) return '';
  const more = first.names.length - 2;
  return `${WORDS[first.kind][first.names.length > 1 ? 1 : 0]}: ${first.names.slice(0, 2).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}
