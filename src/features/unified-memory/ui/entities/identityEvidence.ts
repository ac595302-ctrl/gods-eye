import type { WorldMemoryIdentityCandidate } from '../../../../types/worldMemory';

/** Plain, per-field reasons a pair is in the identity review queue (Splink-style explainable evidence).
 * The score is the deterministic rule's ranking strength, never a probability. */
export interface IdentityEvidenceLine { text: string; weight: 'strong' | 'moderate' | 'weak' }

const typeWord = (type: string) => (type || 'record').replace(/[_-]+/g, ' ').toLowerCase();

/** A readable publisher from its stored slug: "help-net-security" -> "Help Net Security", "motogp-com" -> "motogp.com". */
export function readablePublisher(slug: string): string {
  const value = slug.trim().toLowerCase();
  if (!value || value === 'unknown-publisher') return 'the same publisher';
  if (/^[wk][a-z]{2,3}$/.test(value)) return value.toUpperCase();
  const domain = value.match(/^(.+?)-(com|org|net|io|co-uk|co|gov|edu)$/);
  if (domain) return domain[1] + '.' + domain[2].replace('-', '.');
  return value.split('-').filter(Boolean).map((word) => (word.length <= 3 && /^(bbc|cnn|npr|abc|nbc|cbs|ap|afp|ft|wsj|nyt|dw|pbs|un|eu|us|uk)$/.test(word) ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1))).join(' ');
}

export function identityEvidence(candidate: Pick<WorldMemoryIdentityCandidate, 'features' | 'leftType' | 'rightType' | 'leftLabel' | 'rightLabel'>): IdentityEvidenceLine[] {
  const features = candidate.features || {};
  const lines: IdentityEvidenceLine[] = [];
  const shared = Array.isArray(features.sharedIdentifiers) ? features.sharedIdentifiers.map(String).filter(Boolean) : [];
  for (const value of shared.slice(0, 3)) {
    const [scheme, ...rest] = value.split(':');
    lines.push({ text: `Same ${scheme} identifier (${rest.join(':')})`, weight: 'strong' });
  }
  if (features.exactNormalizedName === true) {
    const person = /person/i.test(candidate.leftType) || /person/i.test(candidate.rightType);
    lines.push(person
      ? { text: 'Same name. Different people often share a name, so check the context.', weight: 'weak' }
      : { text: 'Same name', weight: 'moderate' });
  }
  if (features.sameArticle === true) lines.push({ text: `The same headline from ${readablePublisher(String(features.publisher || ''))}, received twice (one copy came through Google News)`, weight: 'strong' });
  if (features.normalizedVariant === true) lines.push({ text: 'Same name apart from case, accents, punctuation or a legal suffix such as Inc or Ltd', weight: 'moderate' });
  if (features.aliasMatch === true) lines.push({ text: 'One name is a recorded alias of the other', weight: 'moderate' });
  // Each side already shows its type, so the shared type is only stated when nothing else explains the pair.
  if (!lines.length && (features.compatibleType === true || candidate.leftType === candidate.rightType)) lines.push({ text: `Both are ${typeWord(candidate.leftType)} records`, weight: 'weak' });
  if (!lines.length) lines.push({ text: 'Matched by the deterministic name rule', weight: 'weak' });
  return lines;
}

/** Rule strength in words; the number is a ranking, not a calibrated probability. */
export function identityRuleStrength(score: number): 'Strong' | 'Moderate' | 'Weak' {
  return score >= 0.9 ? 'Strong' : score >= 0.7 ? 'Moderate' : 'Weak';
}
