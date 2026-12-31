import {intersectSourcePolicies,sourcePolicyExpiry} from '../../../platform/memory/adapter/sourcePolicy';
import { stableHash } from '../../../utils/stableHash';
import { getWorldMemoryRelationDefinition, normalizeWorldMemoryRelationType } from './worldMemoryRelationOntology';
import type {
  WorldMemoryEdge,
  WorldMemoryEmbeddingMethod,
  WorldMemoryIngestRequest,
  WorldMemoryInputChunk,
  WorldMemoryNode,
  WorldMemoryPolicyEnvelope,
  WorldMemorySensitivity,
} from '../../../types/worldMemory';
import { sentencesWithin } from '../../../shared/wordLines';

export const WORLD_MEMORY_EMBEDDING_DIMENSIONS = 384;
const MAX_CHUNK_CHARS = 6_000;
const CHUNK_OVERLAP_CHARS = 600;
const JSON_CHUNK_OVERLAP_CHARS = 120;

function resolveChunkOverlapChars(slice: string, maxChars: number) {
  const sample = slice.trimStart().slice(0, 320);
  const jsonLike = /^[\[{]/.test(sample) || (sample.includes('":') && sample.includes('{'));
  if (jsonLike) return Math.min(JSON_CHUNK_OVERLAP_CHARS, Math.floor(maxChars * 0.03));
  return CHUNK_OVERLAP_CHARS;
}

const WORLD_MEMORY_SYNONYMS: Record<string, string[]> = {
  car: ['automobile', 'vehicle'],
  automobile: ['car', 'vehicle'],
  supplier: ['vendor', 'provider'],
  vendor: ['supplier', 'provider'],
  incident: ['breach', 'compromise'],
  breach: ['incident', 'compromise'],
  face: ['facial', 'biometric'],
  biometric: ['face', 'facial'],
  ticker: ['stock', 'equity'],
  stock: ['ticker', 'equity'],
  claim: ['assertion', 'finding'],
  finding: ['claim', 'evidence'],
  evidence: ['citation', 'source', 'artifact'],
  strategy: ['method', 'workflow', 'playbook'],
  failed: ['unsuccessful', 'deadend'],
  successful: ['worked', 'effective'],
  mitre: ['att&ck', 'technique', 'tactic'],
  cve: ['vulnerability', 'advisory'],
  exploit: ['replay', 'verification', 'proof'],
  verified: ['confirmed', 'validated', 'proved'],
};

const FRAMEWORK_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'MITRE ATT&CK', pattern: /\bmitre\b|\batt&ck\b|\battack technique\b/i },
  { label: 'Atomic Red Team', pattern: /\batomic tests?\b|\batomic red team\b/i },
  { label: 'CIS Benchmarks', pattern: /\bcis benchmarks?\b|\bcis controls?\b/i },
  { label: 'OWASP', pattern: /\bowasp\b|\btop 10\b/i },
  { label: 'NIST', pattern: /\bnist\b|\b800-53\b|\bcybersecurity framework\b/i },
  { label: 'CVE', pattern: /\bcve-\d{4}-\d{4,}\b|\bcve\b/i },
  { label: 'Authorized Testing', pattern: /\bauthorized\b|\bresponsible use\b|\baup\b|\bpermission\b/i },
  { label: 'Verification Oracle', pattern: /\boracle\b|\breplay(?:ed|s)?\b|\breproduc(?:e|ible|ed)\b|\bverified finding\b/i },
  { label: 'Cognee-Style ECL', pattern: /\bcognee\b|\bextract[-\s]+transform[-\s]+load\b|\bentity\s+context\s+layer\b/i },
  { label: 'World Model', pattern: /\bworld model\b|\bsemantic memory\b|\bepisodic memory\b|\bknowledge graph\b/i },
];

function stableStringifyWorldMemoryValue(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringifyWorldMemoryValue(entry)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringifyWorldMemoryValue(record[key])}`).join(',')}}`;
}

export function normalizeWorldMemoryText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  try {
    return typeof value === 'object'
      ? stableStringifyWorldMemoryValue(value)
      : JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const STOP_ENTITY_LABEL = /^(The|This|That|When|Where|What|Image|Images|Sources|Tags|User|System|Assistant|Answer|Summary|Status|Unknown|First|Second|Finally|Instead|Then|However|Also|Defaulting|Execute|Utilize|Use|Open|Close|Click|Select|Enter|Home|News|Latest|Continue|Beautiful|Today|Yesterday|Tomorrow|Breaking News|Latest Breaking Headlines|US News|Read More|Live|Photos|Videos|Hallo|Hier|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/i;
const PLACEHOLDER_ENTITY_LABEL = /^(?:add\s+[a-z0-9_]+api[_ -]?key|name\s*\/\s*ticker|[a-z0-9 _-]+-scoped|select\s+(?:a\s+)?(?:name|ticker|source)|enter\s+(?:a\s+)?(?:name|ticker|symbol))$/i;
const SENTENCE_FRAGMENT_BOUNDARY = /[.!?]\s+(?=(?:It|The|Last|Referring|However|Instead|Then|Meanwhile|According|During|After|Before|Following)\b)/i;
const SENTENCE_FRAGMENT_LEADER = /^(?:It|The|This|That|Last|Referring|However|Instead|Then|Meanwhile|According|During|After|Before|Following)\b\s*/i;
const READABLE_LABEL_MAX = 140;
const OPAQUE_NEWS_PREFIX = /^(CBMi|CAIi|CAAq|CAES|AFBVV|BVV95|SAVx|SAVxc|AFQj|0x[a-f0-9]{32,})/i;
const KNOWN_WORLD_LOCATIONS = new Set([
  'afghanistan', 'albania', 'algeria', 'argentina', 'australia', 'austria', 'bangladesh', 'belarus', 'belgium', 'bolivia',
  'bosnia and herzegovina', 'brazil', 'bulgaria', 'cambodia', 'cameroon', 'canada', 'chile', 'china', 'colombia', 'croatia',
  'cuba', 'czechia', 'denmark', 'ecuador', 'egypt', 'ethiopia', 'finland', 'france', 'germany', 'ghana', 'greece', 'haiti',
  'hungary', 'iceland', 'india', 'indonesia', 'iran', 'iraq', 'ireland', 'israel', 'italy', 'japan', 'jordan', 'kazakhstan',
  'kenya', 'lebanon', 'libya', 'lithuania', 'malaysia', 'mexico', 'morocco', 'myanmar', 'nepal', 'netherlands', 'new zealand',
  'nigeria', 'north korea', 'norway', 'pakistan', 'panama', 'peru', 'philippines', 'poland', 'portugal', 'romania', 'russia',
  'saudi arabia', 'serbia', 'singapore', 'slovakia', 'slovenia', 'somalia', 'south africa', 'south korea', 'spain', 'sudan',
  'sweden', 'switzerland', 'syria', 'taiwan', 'thailand', 'tunisia', 'turkey', 'ukraine', 'united arab emirates', 'united kingdom',
  'united states', 'uruguay', 'venezuela', 'vietnam', 'yemen', 'zimbabwe', 'miami', 'lisbon', 'london', 'paris', 'berlin',
  'warsaw', 'kyiv', 'tehran', 'sydney', 'bangkok', 'johannesburg', 'new york', 'los angeles', 'washington', 'chicago',
]);
const ORGANIZATION_LABEL = /\b(?:agency|association|authority|bank|broadcasting|committee|company|corp(?:oration)?|council|department|foundation|group|herald|holdings?|institute|journal|laboratory|labs|media|ministry|network|news|organization|police|post|press|radio|reuters|service|television|times|university|wire|inc\.?|llc|ltd\.?)$/i;

export function inferWorldMemoryEntityType(label: string): 'location' | 'organization' | 'other' {
  const normalized = normalizeWorldMemoryObjectLabel(label);
  if (KNOWN_WORLD_LOCATIONS.has(normalized)) return 'location';
  if (ORGANIZATION_LABEL.test(label.trim())) return 'organization';
  return 'other';
}

function looksLikeSerializedFieldFragment(value: string, allowAttributedQuote = false) {
  const label = value.trim();
  if (!label) return true;
  if (/^(?:null|undefined|true|false|\{\}|\[\])[,;]?$/i.test(label)) return true;
  if (/^(?:["'][A-Za-z_$][\w$.-]*["']|[A-Za-z_$][\w$.-]*["'])\s*:\s*/.test(label)) return true;
  const unquotedField = label.match(/^([A-Za-z_$][\w$.-]*)\s*:\s*(.+)$/);
  if (unquotedField) {
    const [, key, rawValue] = unquotedField;
    const knownMachineField = /^(?:dataset(?:id)?|source(?:id)?|provider|producer(?:id)?|external(?:id)?|metadata|status|type|kind|tags?|url|id|key)$/i.test(key);
    // A literal or a lone number is a serialized value; a sentence that only starts with a number is a headline
    // ("APOD: 2026 November 25 – SPHEREx Seeing Through Dust" never entered Memory, 25 Nov 2026).
    const serializedValue = /^(?:(?:null|undefined|true|false|-?\d+(?:\.\d+)?)[,;]?$|["'[{])/i.test(rawValue.trim());
    // Canonical headlines normalize curly quotes to ASCII. An attributed
    // sentence is readable evidence, while entity labels and machine fields
    // keep their stricter fragment rejection.
    const quote = rawValue.trim().match(/^(["'])([^{}\[\]\r\n]+)\1[.!?]?$/u);
    const attributedQuote = allowAttributedQuote && /^[A-Z][A-Za-z.-]*$/.test(key)
      && quote && quote[2].trim().split(/\s+/).length >= 3;
    if (knownMachineField || (serializedValue && !attributedQuote)) return true;
  }
  if (/^[}\]],?$/.test(label) || /^[{\[]\s*$/.test(label)) return true;
  return false;
}

function looksLikeDomain(label: string) {
  return /^[a-z0-9-]+\.(?:com|org|net|gov|edu|io|ai|co|dev)$/i.test(label);
}

function looksLikeAllowedMachineEntity(label: string) {
  return (
    /^\$[A-Z][A-Z0-9.]{1,9}$/.test(label)
    || /^@[A-Za-z0-9_]{3,32}$/.test(label)
    || /^CVE-\d{4}-\d{4,}$/i.test(label)
    || looksLikeDomain(label)
  );
}

export function isWorldMemoryOpaqueLabel(value: unknown): boolean {
  const label = normalizeWorldMemoryText(value).replace(/\s+/g, ' ').trim();
  if (!label) return true;
  if (looksLikeAllowedMachineEntity(label)) return false;

  const compact = label.replace(/\s+/g, '');
  if (compact.length < 18) return false;
  if (/^[0-9a-f]{24,}$/i.test(compact)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(label)) return true;
  if (OPAQUE_NEWS_PREFIX.test(compact)) return true;

  const hasWhitespace = /\s/.test(label);
  if (!hasWhitespace && compact.length > 64) {
    const urlSafeChars = compact.match(/[A-Za-z0-9_-]/g)?.length || 0;
    const charCoverage = urlSafeChars / compact.length;
    const digits = compact.match(/\d/g)?.length || 0;
    const upper = compact.match(/[A-Z]/g)?.length || 0;
    const lower = compact.match(/[a-z]/g)?.length || 0;
    const vowels = compact.match(/[aeiou]/gi)?.length || 0;
    const mixedCaseOpaque = upper > 12 && lower > 12 && digits > 2;
    const lowLanguageSignal = vowels / compact.length < 0.2 && digits > 4;
    if (charCoverage > 0.96 && (mixedCaseOpaque || lowLanguageSignal || compact.length > 120)) return true;
  }

  if (hasWhitespace) {
    const words = label.split(/\s+/);
    if (words.length >= 2) {
      const vowels = label.match(/[aeiou]/gi)?.length || 0;
      if (vowels / label.length >= 0.12) return false;
    }
    if (words.some((word) => word.length > 72 && isWorldMemoryOpaqueLabel(word))) return true;
  }

  return false;
}

const LABEL_BRACKETS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
/** Removes wrapping/stray brackets only. A balanced pair is part of the name:
 * "Alphabet Inc. (Class A)" and "Apple (AAPL)" keep their closing bracket. */
function stripUnbalancedBrackets(value: string) {
  let text = value;
  for (let pass = 0; pass < 8; pass += 1) {
    const before = text;
    const open = text[0], close = open ? LABEL_BRACKETS[open] : undefined;
    if (close && text.endsWith(close) && balancedBrackets(text.slice(1, -1))) text = text.slice(1, -1).trim();
    for (const [opener, closer] of Object.entries(LABEL_BRACKETS)) {
      const count = (char: string) => text.split(char).length - 1;
      while (text.endsWith(closer) && count(closer) > count(opener)) text = text.slice(0, -1).trim();
      while (text.startsWith(opener) && count(opener) > count(closer)) text = text.slice(1).trim();
    }
    if (text === before) break;
  }
  return text;
}
function balancedBrackets(value: string) {
  const stack: string[] = [];
  for (const char of value) {
    if (LABEL_BRACKETS[char]) stack.push(LABEL_BRACKETS[char]);
    else if (Object.values(LABEL_BRACKETS).includes(char) && stack.pop() !== char) return false;
  }
  return stack.length === 0;
}

// Graph projection cleans the same labels on every Load next page; the cleaning is a pure function of
// the text and options, so short string labels are remembered (bounded: cleared past 50,000 entries).
const sanitizedLabels = new Map<string, string>();
/** The longest headline kept whole when no whole sentence of it fits the caller's bound. Longer text is body copy. */
export const WHOLE_HEADLINE_MAX = 300;
type LabelOptions = {
  allowAttributedQuote?: boolean;
  /** For a record's title (an article, source or event): when no whole sentence fits the bound, keep the whole title
   * (up to WHOLE_HEADLINE_MAX) rather than lose it; captions wrap. Entity names leave this off, so a long one-sentence
   * "name" found in text is still refused. */
  wholeHeadline?: boolean;
};
export function sanitizeWorldMemoryLabel(value: unknown, maxLength = READABLE_LABEL_MAX, options: LabelOptions = {}): string {
  if (typeof value !== 'string' || value.length > 2000) return sanitizeWorldMemoryLabelNow(value, maxLength, options);
  const key = `${maxLength}|${options.allowAttributedQuote ? 1 : 0}|${options.wholeHeadline ? 1 : 0}|${value}`;
  const known = sanitizedLabels.get(key);
  if (known !== undefined) return known;
  const cleaned = sanitizeWorldMemoryLabelNow(value, maxLength, options);
  if (sanitizedLabels.size >= 50_000) sanitizedLabels.clear();
  sanitizedLabels.set(key, cleaned);
  return cleaned;
}
/** Quotes around a label go; a quote that belongs to words inside it stays ("WATCH: Rockettes bring magic to 'GMA'"). */
function stripWrappingQuotes(value: string) {
  let text = value.trim();
  while (text) {
    const first = /^[`"']/.test(text) ? text[0] : '', last = /[`"']$/.test(text) ? text.at(-1)! : '';
    const opens = (quote: string, within: string) => within.split('').some((letter, index) => letter === quote && index > 0 && /[\s([—–-]/.test(within[index - 1]));
    const closes = (quote: string, within: string) => within.split('').some((letter, index) => letter === quote && index > 0 && !/[\s([—–-]/.test(within[index - 1]) && !/[\p{L}\p{N}]/u.test(within[index + 1] || ''));
    if (first && first === last && text.length > 1 && !opens(first, text.slice(1, -1)) && !closes(first, text.slice(1, -1))) text = text.slice(1, -1).trim();
    else if (first && !closes(first, text)) text = text.slice(1).trim();
    else if (last && !opens(last, text.slice(0, -1)) && first !== last) text = text.slice(0, -1).trim();
    else break;
  }
  return text;
}
function sanitizeWorldMemoryLabelNow(value: unknown, maxLength: number, options: LabelOptions): string {
  let cleaned = normalizeWorldMemoryText(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (looksLikeSerializedFieldFragment(cleaned, options.allowAttributedQuote)) return '';
  // The final quote of an attributed evidence headline belongs to its title.
  const attributedTitle = options.allowAttributedQuote
    && /^[A-Z][A-Za-z.-]*:\s*(["'])[^{}\[\]\r\n]+\1[.!?]?$/.test(cleaned);
  // Strip wrapping noise, not an evidence headline's closing quotation mark.
  if (!attributedTitle) {
    cleaned = stripWrappingQuotes(stripUnbalancedBrackets(stripWrappingQuotes(cleaned)));
  }
  if (!cleaned || /^©\s*/.test(cleaned) || STOP_ENTITY_LABEL.test(cleaned) || PLACEHOLDER_ENTITY_LABEL.test(cleaned) || isWorldMemoryOpaqueLabel(cleaned)) return '';
  // A label is kept whole or not at all (no ellipsis): over the bound, its whole sentences that fit. A record title with
  // no whole sentence that fits is kept whole up to WHOLE_HEADLINE_MAX; otherwise nothing.
  if (cleaned.length <= maxLength) return cleaned;
  return sentencesWithin(cleaned, maxLength) || (options.wholeHeadline && cleaned.length <= WHOLE_HEADLINE_MAX ? cleaned : '');
}

function escapedPattern(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
}

function occurrenceOffsets(text: string, label: string) {
  const normalizedLabel = sanitizeWorldMemoryLabel(label, 96);
  if (!normalizedLabel) return [];
  const matches: number[] = [];
  const pattern = new RegExp(`\\b${escapedPattern(normalizedLabel)}\\b`, 'gi');
  for (const match of text.matchAll(pattern)) {
    if (typeof match.index === 'number') matches.push(match.index);
    if (matches.length >= 12) break;
  }
  return matches;
}

/** Scores evidenced textual proximity below explicit structured relations. */
export function scoreWorldMemoryCoOccurrence(text: string, leftLabel: string, rightLabel: string) {
  const left = occurrenceOffsets(text, leftLabel);
  const right = occurrenceOffsets(text, rightLabel);
  if (!left.length || !right.length) return null;
  let minimumDistance = Number.POSITIVE_INFINITY;
  for (const leftOffset of left) {
    for (const rightOffset of right) minimumDistance = Math.min(minimumDistance, Math.abs(leftOffset - rightOffset));
  }
  const proximity = minimumDistance <= 180 ? 0.2 : minimumDistance <= 500 ? 0.13 : minimumDistance <= 1_200 ? 0.07 : 0.02;
  const repetition = Math.min(0.1, (Math.min(left.length, right.length) - 1) * 0.025);
  const confidence = Math.min(0.67, 0.34 + proximity + repetition);
  return {
    confidence: Number(confidence.toFixed(3)),
    minimumDistance,
    leftMentions: left.length,
    rightMentions: right.length,
  };
}

export function scoreWorldMemoryMention(text: string, title: string, label: string) {
  const mentions = occurrenceOffsets(text, label).length;
  const titleMatch = occurrenceOffsets(title, label).length > 0;
  const confidence = Math.min(0.9, 0.56 + Math.min(0.2, mentions * 0.05) + (titleMatch ? 0.1 : 0));
  return {
    confidence: Number(confidence.toFixed(3)),
    mentionCount: mentions,
    titleMatch,
  };
}

export function normalizeWorldMemoryGraphPayload(raw: unknown): {
  nodes: import('../../../types/worldMemory').WorldMemoryNode[];
  edges: import('../../../types/worldMemory').WorldMemoryEdge[];
  offset: number;
  nextOffset?: number;
  totalEligible: number;
  hasMore: boolean;
  truncated: boolean;
  diagnostics?: import('../../../types/worldMemory').WorldMemoryGraphDiagnostics;
} {
  if (!raw || typeof raw !== 'object') return { nodes: [], edges: [], offset: 0, totalEligible: 0, hasMore: false, truncated: false };
  const payload = raw as Record<string, unknown>;
  const graph = payload.graph && typeof payload.graph === 'object' ? payload.graph as Record<string, unknown> : payload;
  const nodes = Array.isArray(graph.nodes) ? graph.nodes as import('../../../types/worldMemory').WorldMemoryNode[] : [];
  return {
    nodes,
    edges: Array.isArray(graph.edges) ? graph.edges as import('../../../types/worldMemory').WorldMemoryEdge[] : [],
    offset: Number.isFinite(Number(graph.offset)) ? Math.max(0, Number(graph.offset)) : 0,
    nextOffset: Number.isFinite(Number(graph.nextOffset)) ? Math.max(0, Number(graph.nextOffset)) : undefined,
    totalEligible: Number.isFinite(Number(graph.totalEligible)) ? Math.max(0, Number(graph.totalEligible)) : nodes.length,
    hasMore: Boolean(graph.hasMore ?? graph.truncated),
    truncated: Boolean(graph.truncated ?? graph.hasMore),
    diagnostics: graph.diagnostics && typeof graph.diagnostics === 'object'
      ? graph.diagnostics as import('../../../types/worldMemory').WorldMemoryGraphDiagnostics
      : undefined,
  };
}

export function isRenderableWorldMemoryNode(
  node: Pick<WorldMemoryNode, 'kind' | 'label'>,
  options: { includeInfrastructure?: boolean } = {},
) {
  if (!options.includeInfrastructure && ['source', 'chunk', 'app', 'scope', 'project', 'dataset', 'tag'].includes(node.kind)) return false;
  return Boolean(sanitizeWorldMemoryLabel(node.label, READABLE_LABEL_MAX, {allowAttributedQuote:node.kind==='evidence',wholeHeadline:node.kind!=='chunk'}));
}

const GENERIC_WORLD_MEMORY_TITLE = /^(?:blackboard\s*[·•/-]\s*)?(?:flash[-\s]?wire\s*[·•/-]\s*)?(?:event|memory packet|app memory packet|snapshot|record|untitled|unknown|data packet)$/i;
const TITLE_KEYS = ['title', 'headline', 'eventTitle', 'articleTitle', 'name', 'label', 'summary', 'description'];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter(Boolean) as Record<string, unknown>[] : [];
}

function textField(record: Record<string, unknown> | null | undefined, keys: string[], maxLength = 240, options: LabelOptions = {}) {
  if (!record) return '';
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') {
      const cleaned = sanitizeWorldMemoryLabel(value, maxLength, options);
      if (cleaned) return cleaned;
    }
  }
  return '';
}

function numberField(record: Record<string, unknown> | null | undefined, keys: string[]) {
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
    if (Number.isFinite(numeric)) return numeric;
  }
  return undefined;
}

function isGenericWorldMemoryTitle(value: unknown) {
  const cleaned = normalizeWorldMemoryText(value).replace(/\s+/g, ' ').trim();
  if (!cleaned) return true;
  if (isWorldMemoryOpaqueLabel(cleaned)) return true;
  if (/^flash[-\s]?wire\b/i.test(cleaned) && cleaned.length > 28
    && !/^(?:flash[-\s]?wire\s*[·•/-]\s*)?(?:event|snapshot|record|memory packet)$/i.test(cleaned)) {
    return false;
  }
  return GENERIC_WORLD_MEMORY_TITLE.test(cleaned);
}

function titleCandidateFromJsonText(text: string) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return '';
  try {
    const parsed = JSON.parse(trimmed);
    const record = Array.isArray(parsed) ? asRecord(parsed[0]) : asRecord(parsed);
    return textField(record, TITLE_KEYS, 180);
  } catch {
    return '';
  }
}

function titleCandidateFromText(text: string) {
  const firstLine = text
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((line) => line.trim())
    .find((line) => line.length > 12 && !isWorldMemoryOpaqueLabel(line));
  const firstSentence = firstLine || text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)[0] || '';
  return sanitizeWorldMemoryLabel(firstSentence, 180);
}

export function deriveReadableWorldMemoryTitle(input: Pick<WorldMemoryIngestRequest, 'title' | 'sourceApp' | 'sourceKind' | 'metadata'>, text = '') {
  const metadata = asRecord(input.metadata) || {};
  if(input.sourceApp==='files'&&input.sourceKind==='app_data'&&metadata.adapterContract==='unified-memory-adapter/v1'){
    const selected=sanitizeWorldMemoryLabel(input.title,180,{wholeHeadline:true});
    if(selected)return selected;
  }
  const candidates = [
    textField(metadata, ['title', 'headline', 'eventTitle', 'articleTitle', 'name', 'label'], 180, { wholeHeadline: true }),
    titleCandidateFromJsonText(text),
    input.title,
    titleCandidateFromText(text),
    `${input.sourceApp || 'app'} ${input.sourceKind || 'memory'}`.replace(/[_-]/g, ' '),
  ];
  for (const [index, candidate] of candidates.entries()) {
    // Supplied titles are kept whole; a first sentence taken from body text keeps the strict bound.
    const label = sanitizeWorldMemoryLabel(candidate, 180, { wholeHeadline: index < 3 });
    if (label && !isGenericWorldMemoryTitle(label)) return label;
  }
  return sanitizeWorldMemoryLabel(`${input.sourceApp || 'app'} ${input.sourceKind || 'memory'}`.replace(/[_-]/g, ' '), 120) || 'World Memory record';
}

type ExtractedMemoryLocation = {
  id: string;
  label: string;
  lat?: number;
  lng?: number;
  address?: string;
  confidence?: number;
  category?: string;
  notes?: string;
};

function extractLocationFromRecord(record: Record<string, unknown>, fallbackId: string): ExtractedMemoryLocation | null {
  const data = asRecord(record.data) || asRecord(record.metadata) || record;
  const lat = numberField(data, ['lat', 'latitude', 'y']);
  const lng = numberField(data, ['lng', 'lon', 'longitude', 'x']);
  const label = textField(record, ['label', 'name', 'title', 'address', 'place'], 120)
    || textField(data, ['label', 'name', 'title', 'address', 'place'], 120)
    || (lat != null && lng != null ? `${lat.toFixed(5)}, ${lng.toFixed(5)}` : '');
  if (!label) return null;
  return {
    id: String(record.id || data.id || fallbackId),
    label,
    lat,
    lng,
    address: textField(data, ['address'], 200) || undefined,
    confidence: numberField(record, ['confidence']) ?? numberField(data, ['confidence']),
    category: textField(record, ['category', 'type'], 80) || undefined,
    notes: textField(record, ['notes', 'summary', 'description'], 240) || undefined,
  };
}

function extractWorldMemoryLocations(input: { metadata?: Record<string, unknown>; text?: string }) {
  const metadata = asRecord(input.metadata) || {};
  const locations: ExtractedMemoryLocation[] = [];
  const push = (record: Record<string, unknown>, index: number) => {
    const location = extractLocationFromRecord(record, `loc-${index}`);
    if (location && !locations.some((existing) => existing.label.toLowerCase() === location.label.toLowerCase())) locations.push(location);
  };

  [...asRecordArray(metadata.locations), ...asRecordArray(metadata.geo), ...asRecordArray(metadata.pins), ...asRecordArray(metadata.osintPins)]
    .forEach(push);

  const direct = extractLocationFromRecord(metadata, 'direct');
  if (direct && !locations.some((existing) => existing.label.toLowerCase() === direct.label.toLowerCase())) locations.push(direct);

  return locations.slice(0, 64);
}

type StructuredWorldMemoryObject = {
  id: string;
  label: string;
  kind: WorldMemoryNode['kind'];
  type: string;
  summary?: string;
  tags?: string[];
  confidence?: number;
  lat?: number;
  lng?: number;
  metadata?: Record<string, unknown>;
};

function mapStructuredObjectKind(type: string): WorldMemoryNode['kind'] {
  const lower = type.toLowerCase();
  if (/document[_\s-]?observation|source[_\s-]?observation|article[_\s-]?observation|mention[_\s-]?evidence/.test(lower)) return 'evidence';
  if (/investigation[_\s-]?run|intel[_\s-]?run|research[_\s-]?run|session/.test(lower)) return 'investigation_run';
  if (/contradiction|counterevidence|counter[-\s]?claim|conflict/.test(lower)) return 'contradiction';
  if (/hypothesis|assumption|theory/.test(lower)) return 'hypothesis';
  if (/claim|assertion|finding|conclusion/.test(lower)) return 'claim';
  if (/evidence|citation|source[_\s-]?reference|artifact|excerpt/.test(lower)) return 'evidence';
  if (/agent|specialist|researcher/.test(lower)) return 'agent';
  if (/task|assignment|work[_\s-]?item/.test(lower)) return 'task';
  if (/location|place|geo|pin|address/.test(lower)) return 'location';
  if (/event|incident|wire|article|feed|alert|occurrence/.test(lower)) return 'event';
  if (/id|identifier|handle|social|contact|email|phone|vehicle|asset|device|domain|account/.test(lower)) return 'identifier';
  if (/dataset|collection|layer/.test(lower)) return 'dataset';
  if (/document|file|source/.test(lower)) return 'source';
  return 'entity';
}

function extractStructuredWorldMemoryObjects(metadata: Record<string, unknown>) {
  const records = [
    ...asRecordArray(metadata.objects),
    ...asRecordArray(metadata.entities),
    ...asRecordArray(metadata.identifiers),
    ...asRecordArray(metadata.osintIdentifiers),
  ];
  const objects: StructuredWorldMemoryObject[] = [];
  for (const record of records) {
    const type = String(record.type || record.kind || 'entity');
    const data = asRecord(record.data) || {};
    const label = textField(record, ['label', 'name', 'title'], 140) || textField(data, ['label', 'name', 'title'], 140);
    if (!label) continue;
    const kind = mapStructuredObjectKind(type);
    objects.push({
      id: String(record.id || stableHash(`${type}|${label}`)).slice(0, 96),
      label,
      kind,
      type,
      summary: textField(record, ['summary', 'description', 'notes'], 360) || textField(data, ['summary', 'description', 'notes'], 360) || undefined,
      tags: Array.isArray(record.tags) ? record.tags.map(String).slice(0, 16) : undefined,
      confidence: numberField(record, ['confidence']),
      lat: numberField(data, ['lat', 'latitude', 'y']) ?? numberField(record, ['lat', 'latitude', 'y']),
      lng: numberField(data, ['lng', 'lon', 'longitude', 'x']) ?? numberField(record, ['lng', 'lon', 'longitude', 'x']),
      metadata: { ...record, data },
    });
  }
  return objects.slice(0, 180);
}

function extractStructuredWorldMemoryLinks(metadata: Record<string, unknown>) {
  return [
    ...asRecordArray(metadata.links),
    ...asRecordArray(metadata.connections),
    ...asRecordArray(metadata.osintLinks),
  ].slice(0, 360);
}

function relationFromStructuredLink(type: unknown): WorldMemoryEdge['relation'] {
  const normalized = normalizeWorldMemoryRelationType(type);
  if (getWorldMemoryRelationDefinition(normalized)) return normalized as WorldMemoryEdge['relation'];
  const lower = String(type || '').toLowerCase();
  if (/contribut(?:es?|ed|ing)[_\s-]+to/.test(lower)) return 'contributes_to';
  if (/\bcaus(?:e|es|ed|ing|al)\b/.test(lower)) return 'causes';
  if (/\benabl(?:e|es|ed|ing)\b/.test(lower)) return 'enables';
  if (/\bprevent(?:s|ed|ing)?\b/.test(lower)) return 'prevents';
  if (/\bmitigat(?:e|es|ed|ing|ion)\b/.test(lower)) return 'mitigates';
  if (/\bpreced(?:e|es|ed|ing)\b/.test(lower)) return 'precedes';
  if (/participat(?:e|es|ed|ing)|actor[_\s-]+in/.test(lower)) return 'participates_in';
  if (/target(?:s|ed|ing)?|acts?[_\s-]+on/.test(lower)) return 'acts_on';
  if (/reports?[_\s-]+on|describes?[_\s-]+event/.test(lower)) return 'reports_on';
  if (/moves?[_\s-]+from|originates?[_\s-]+at/.test(lower)) return 'moves_from';
  if (/moves?[_\s-]+to|destinat(?:ion|ed)/.test(lower)) return 'moves_to';
  if (/suppl(?:y|ies|ied)|provides?[_\s-]+to/.test(lower)) return 'supplies';
  if (/depends?[_\s-]+on|dependency/.test(lower)) return 'depends_on';
  if (/\boperat(?:e|es|ed|or)\b/.test(lower)) return 'operates';
  if (/\bowns?|ownership/.test(lower)) return 'owns';
  if (/\bcontrols?|controlled[_\s-]+by/.test(lower)) return 'controls';
  if (/stored[_\s-]+at|warehouse/.test(lower)) return 'stored_at';
  if (/transit(?:ed|s|ing)?|routes?[_\s-]+through/.test(lower)) return 'transited';
  if (/scheduled[_\s-]+for/.test(lower)) return 'scheduled_for';
  if (/delayed[_\s-]+by/.test(lower)) return 'delayed_by';
  if (/disrupted[_\s-]+by/.test(lower)) return 'disrupted_by';
  if (/contradict|refute|conflict|counterevidence/.test(lower)) return 'contradicts';
  if (/part[_\s-]?of[_\s-]?(?:run|investigation)|belongs[_\s-]?to[_\s-]?run/.test(lower)) return 'part_of_run';
  if (/produced|generated|authored/.test(lower)) return 'produced_by';
  if (/assigned|delegated/.test(lower)) return 'assigned_to';
  if (/\bcites?\b|citation/.test(lower)) return 'cites';
  if (/\bsupports?\b/.test(lower)) return 'supports';
  if (/nearby|proximity|adjacent|route|distance/.test(lower)) return 'nearby';
  if (/located|where|place|address/.test(lower)) return 'located_at';
  if (/same|duplicate|canonical|merged/.test(lower)) return 'same_event_as';
  if (/entity|actor|mentions/.test(lower)) return 'shares_entity';
  if (/location|nearby|co[-\s]?located/.test(lower)) return 'shares_location';
  if (/identifier|handle|contact|account/.test(lower)) return 'has_identifier';
  if (/pin/.test(lower)) return 'has_pin';
  if (/support|evidence|citation|source/.test(lower)) return 'supported_by';
  if (/derive|origin/.test(lower)) return 'derived_from';
  return 'linked_to';
}

function structuredLinkEndpointLabel(record: Record<string, unknown>, explicitKeys: string[], fallback: string) {
  return textField(record, explicitKeys, 120) || sanitizeWorldMemoryLabel(fallback, 120);
}

function structuredLinkEndpointKind(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    if (record[key]) return mapStructuredObjectKind(String(record[key]));
  }
  return 'entity' as WorldMemoryNode['kind'];
}

export function tokenizeWorldMemory(text: string) {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9$@._:-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && token.length < 96 && !isWorldMemoryOpaqueLabel(token));
  const expanded = new Set<string>();
  for (const token of tokens) {
    expanded.add(token);
    // Own entries only: a word such as "constructor" must not read Object.prototype (25 Nov 2026: an article containing
    // it could never enter Memory, 'function is not iterable').
    for (const synonym of (Object.hasOwn(WORLD_MEMORY_SYNONYMS, token) ? WORLD_MEMORY_SYNONYMS[token] : [])) expanded.add(synonym);
    if (token.endsWith('ies') && token.length > 5) expanded.add(`${token.slice(0, -3)}y`);
    if (token.endsWith('s') && token.length > 4) expanded.add(token.slice(0, -1));
  }
  return [...expanded];
}

function hashToken(token: string, dimensions: number) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % dimensions;
}

export function normalizeEmbedding(values: number[], dimensions = WORLD_MEMORY_EMBEDDING_DIMENSIONS) {
  const output = Array.from({ length: dimensions }, (_, index) => {
    const value = Number(values[index] || 0);
    return Number.isFinite(value) ? value : 0;
  });
  const norm = Math.sqrt(output.reduce((sum, value) => sum + value * value, 0)) || 1;
  return output.map((value) => Number((value / norm).toFixed(6)));
}

export function buildWorldMemoryEmbedding(text: string, dimensions = WORLD_MEMORY_EMBEDDING_DIMENSIONS) {
  const values = Array.from({ length: dimensions }, () => 0);
  const tokens = tokenizeWorldMemory(text);
  for (const token of tokens) {
    const sign = token.charCodeAt(0) % 2 === 0 ? 1 : -1;
    values[hashToken(token, dimensions)] += sign / Math.sqrt(Math.max(1, tokens.length));
  }
  return normalizeEmbedding(values, dimensions);
}

export function worldMemoryChunkText(text: string, maxChars = MAX_CHUNK_CHARS) {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < cleaned.length) {
    const hardEnd = Math.min(cleaned.length, cursor + maxChars);
    const window = cleaned.slice(cursor, hardEnd);
    const softBreak = Math.max(
      window.lastIndexOf('\n\n'),
      window.lastIndexOf('. '),
      window.lastIndexOf('; '),
    );
    const end = hardEnd < cleaned.length && softBreak > maxChars * 0.45
      ? cursor + softBreak + 1
      : hardEnd;
    chunks.push(cleaned.slice(cursor, end).trim());
    if (end >= cleaned.length) break;
    const overlap = resolveChunkOverlapChars(cleaned.slice(cursor, end), maxChars);
    cursor = Math.max(cursor + 1, end - overlap);
  }
  return chunks.filter(Boolean);
}

/** Inverse of worldMemoryChunkText for spans it made: each span after the first starts with the overlap the chunker
 * kept (resolveChunkOverlapChars of the previous span, less any whitespace trimmed at the cut). Returns null when a
 * boundary has no such overlap. A caller that needs the exact text re-splits the result and compares. */
export function joinWorldMemoryChunks(spans: readonly string[], maxChars = MAX_CHUNK_CHARS): string | null {
  let joined = spans[0] || '';
  for (let index = 1; index < spans.length; index++) {
    const span = spans[index], expected = resolveChunkOverlapChars(spans[index - 1], maxChars);
    let overlap = -1;
    for (let size = Math.min(expected, span.length, joined.length); size >= Math.max(1, expected - 16); size--) {
      if (joined.endsWith(span.slice(0, size))) { overlap = size; break; }
    }
    if (overlap < 0) return null;
    joined += span.slice(overlap);
  }
  return joined;
}

const WORLD_MEMORY_VOLATILE_METADATA_KEYS = new Set([
  'action',
  'approvedAt',
  'bridge',
  'bridgeAttempts',
  'bridgeFailureCode',
  'capturedAt',
  'deadLetteredAt',
  'lastBridgeError',
  'lastBridgeFailureAt',
  'policyEnvelope',
  'replayedFromDeadLetterAt',
  'worldMemoryDelivery',
  'studioWriteBasis', // concurrency witness, never report content
]);

function canonicalWorldMemorySemanticValue(value: unknown, key?: string): unknown {
  if (key && WORLD_MEMORY_VOLATILE_METADATA_KEYS.has(key)) return undefined;
  if (typeof value === 'string') return value.normalize('NFKC').replace(/\r\n/g, '\n');
  if (value == null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((entry) => canonicalWorldMemorySemanticValue(entry));
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(record)
    .filter((entryKey) => !WORLD_MEMORY_VOLATILE_METADATA_KEYS.has(entryKey))
    .sort()
    .flatMap((entryKey) => {
      const entry = canonicalWorldMemorySemanticValue(record[entryKey], entryKey);
      return entry === undefined ? [] : [[entryKey, entry]];
    }));
}

/**
 * Hash only admission-relevant source data. Operational metadata, generated
 * embeddings, retry timestamps, and caller action labels are intentionally
 * excluded so a replay cannot become a new semantic revision. Structured
 * metadata, facets, labels, locations, and image fields remain included.
 */
export function worldMemoryContentHash(input: Pick<WorldMemoryIngestRequest, 'title' | 'sourceApp' | 'sourceKind'>
  & Partial<Pick<WorldMemoryIngestRequest, 'scopeKey' | 'projectId' | 'datasetId' | 'sensitivity' | 'text' | 'tags' | 'labels' | 'entities' | 'metadata' | 'policy'>>
  & { chunks?: WorldMemoryInputChunk[]; id?: string }) {
  const semantic = {
    title: input.title || '',
    sourceApp: input.sourceApp || '',
    sourceKind: input.sourceKind || '',
    scopeKey: input.scopeKey || null,
    projectId: input.projectId || null,
    datasetId: input.datasetId || null,
    sensitivity: input.sensitivity || 'internal',
    text: input.text || '',
    chunks: (input.chunks || []).map((chunk) => ({
      title: chunk.title || '',
      text: chunk.text || '',
      metadata: canonicalWorldMemorySemanticValue(chunk.metadata || {}),
    })),
    tags: [...new Set((input.tags || []).map(String).filter(Boolean))].sort(),
    labels: [...new Set((input.labels || []).map(String).filter(Boolean))].sort(),
    entities: [...new Set((input.entities || []).map(String).filter(Boolean))].sort(),
    metadata: canonicalWorldMemorySemanticValue(input.metadata || {}),
  };
  return stableHash(canonicalWorldMemorySemanticValue(semantic));
}

const POLICY_RETENTION = new Set<WorldMemoryPolicyEnvelope['retention']>(['session', '30_days', '1_year', 'indefinite']);
const POLICY_EXPORT = new Set<WorldMemoryPolicyEnvelope['exportPolicy']>(['allowed', 'restricted', 'prohibited']);
const POLICY_MODEL_PROCESSING = new Set<WorldMemoryPolicyEnvelope['modelProcessing']>(['allowed', 'local_only', 'prohibited']);
const POLICY_PII = new Set<WorldMemoryPolicyEnvelope['piiClassification']>(['none', 'possible', 'confirmed', 'unknown']);

function policyValue<T extends string>(value: unknown, allowed: Set<T>, fallback: T): T {
  return allowed.has(value as T) ? value as T : fallback;
}

/**
 * Resolve caller hints into a server-owned policy envelope. Restricted inputs
 * can be tightened by callers, but cannot opt back into export or remote model
 * processing. This keeps policy at the persistence boundary without breaking
 * older producers that predate explicit envelopes.
 */
export function resolveWorldMemoryPolicyEnvelope(input: Pick<WorldMemoryIngestRequest,
  'sourceApp' | 'scopeKey' | 'sensitivity' | 'policy' | 'metadata' | 'createdAt'
>): WorldMemoryPolicyEnvelope {
  const inherited=input.metadata?.policyEnvelope as WorldMemoryIngestRequest['policy']|undefined;
  const requested=intersectSourcePolicies(inherited,input.policy,{sensitivity:input.sensitivity||'internal'});
  const sensitivity:WorldMemorySensitivity=requested.sensitivity||'internal';
  const restricted = sensitivity === 'restricted';
  const sensitive = sensitivity === 'sensitive';
  const requestedApps = Array.isArray(requested.allowedApplications)
    ? requested.allowedApplications.map(String).map((value) => value.trim()).filter(Boolean).slice(0, 32)
    : [];
  const allowedApplications = requested.allowedApplications !== undefined ? requestedApps : [input.sourceApp || 'unknown'];
  const metadata = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};
  const jurisdiction = typeof requested.jurisdiction === 'string'
    ? requested.jurisdiction.trim().slice(0, 80) || null
    : typeof metadata.jurisdiction === 'string'
      ? metadata.jurisdiction.trim().slice(0, 80) || null
      : null;

  return {
    version: 1,
    scope: String(requested.scope || input.scopeKey || 'global').trim().slice(0, 120) || 'global',
    sensitivity,
    retention: policyValue(requested.retention, POLICY_RETENTION, restricted ? '1_year' : 'indefinite'),
    allowedApplications,
    exportPolicy: restricted
      ? 'prohibited'
      : sensitive
        ? policyValue(requested.exportPolicy, POLICY_EXPORT, 'restricted') === 'allowed' ? 'restricted' : policyValue(requested.exportPolicy, POLICY_EXPORT, 'restricted')
        : policyValue(requested.exportPolicy, POLICY_EXPORT, 'allowed'),
    // Restricted records are never cloud-processed; an explicit 'prohibited'
    // request stays prohibited rather than being widened to local processing.
    modelProcessing: restricted
      ? policyValue(requested.modelProcessing, POLICY_MODEL_PROCESSING, 'local_only') === 'prohibited' ? 'prohibited' : 'local_only'
      : policyValue(requested.modelProcessing, POLICY_MODEL_PROCESSING, 'allowed'),
    piiClassification: policyValue(requested.piiClassification, POLICY_PII, restricted ? 'possible' : 'unknown'),
    jurisdiction,
    // Inherited absolute expiry (from a dated parent) survives the copy; the copy's
    // own dated retention can only end it sooner.
    ...(()=>{const approvedAt=input.createdAt||new Date().toISOString();const expiresAt=sourcePolicyExpiry({retention:requested.retention,approvedAt,expiresAt:requested.expiresAt});return {...(expiresAt?{expiresAt}:{}),approvedAt};})(),
    approvedBy: 'server_policy_v1',
  };
}

/**
 * Policy identity excludes approval time because replays and restarts must not
 * look like policy changes. A policy code change must change the explicit
 * semantic version below so existing sources are eligible for reevaluation.
 */
export function worldMemoryPolicyRevision(input: Pick<WorldMemoryIngestRequest,
  'sourceApp' | 'scopeKey' | 'sensitivity' | 'policy' | 'metadata' | 'createdAt'
>) {
  const policy = resolveWorldMemoryPolicyEnvelope(input);
  return stableHash({
    schemaVersion: 1,
    version: policy.version,
    scope: policy.scope,
    sensitivity: policy.sensitivity,
    retention: policy.retention,
    allowedApplications: [...policy.allowedApplications].sort(),
    exportPolicy: policy.exportPolicy,
    modelProcessing: policy.modelProcessing,
    piiClassification: policy.piiClassification,
    jurisdiction: policy.jurisdiction || null,
    // Only an inherited absolute expiry is identity; a copy's own derived expiry
    // follows its approval time, which replays must not turn into a policy change.
    ...(inheritedExpiry(input) ? { inheritedExpiresAt: inheritedExpiry(input) } : {}),
    approvedBy: policy.approvedBy,
  });
}

/**
 * Recreate the revision recorded at ingest. Only a deadline computed from
 * this approval can be removed. Supplying approvedAt in the input policy
 * would immediately derive that deadline again as an inherited one.
 */
export function approvedPolicyRevision(owner: Pick<WorldMemoryIngestRequest,'sourceApp'|'scopeKey'|'sensitivity'>,
  policy: WorldMemoryPolicyEnvelope, expected?: unknown) {
  const input = {...owner, createdAt:policy.approvedAt};
  const actual = worldMemoryPolicyRevision({...input,policy});
  if (expected == null || expected === actual) return actual;
  const {expiresAt,approvedAt,...terms}=policy;
  if (!expiresAt || sourcePolicyExpiry({retention:policy.retention,approvedAt}) !== expiresAt) return null;
  const derived = worldMemoryPolicyRevision({...input,policy:terms});
  return derived === expected ? derived : null;
}

function inheritedExpiry(input: Pick<WorldMemoryIngestRequest, 'policy' | 'metadata'>) {
  return intersectSourcePolicies(input.metadata?.policyEnvelope as WorldMemoryIngestRequest['policy'] | undefined, input.policy).expiresAt || null;
}

function stableNodeKey(kind: string, label: string) {
  return `${kind}:${stableHash(label.toLowerCase()).slice(0, 18)}`;
}

export function normalizeWorldMemoryObjectLabel(value: unknown) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9@.$' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalWorldMemoryObjectKey(input: {
  kind: string;
  label: string;
  subtype?: string | null;
  upstreamId?: string | null;
  externalId?: string | null;
  coverageClusterId?: string | null;
  context?: string | null;
}) {
  const kind = String(input.kind || 'entity').toLowerCase();
  if (input.coverageClusterId && kind === 'event') return `coverage:event:${String(input.coverageClusterId).trim().toLowerCase()}`;
  if (input.externalId) return `external:${kind}:${String(input.externalId).trim().toLowerCase()}`;
  if (input.upstreamId) return `upstream:${kind}:${String(input.upstreamId).trim().toLowerCase()}`;
  const label = normalizeWorldMemoryObjectLabel(input.label);
  const subtype = normalizeWorldMemoryObjectLabel(input.subtype || '').replace(/\s+/g, '_');
  const context = normalizeWorldMemoryObjectLabel(input.context || '');
  // Source packets are provenance, not identity. Subtype keeps equal labels in
  // different semantic classes distinct while allowing repeated observations
  // from readers, feeds, imports, and investigations to converge.
  return `${kind}:${stableHash(`${label}|${subtype}|${context}`).slice(0, 28)}`;
}

export function canonicalWorldMemoryRelationKey(input: {
  sourceObjectId: string;
  targetObjectId: string;
  relationType: string;
  direction?: 'directed' | 'symmetric';
}) {
  const direction = input.direction || 'directed';
  const relation = normalizeWorldMemoryObjectLabel(input.relationType).replace(/\s+/g, '_') || 'linked_to';
  const endpoints = direction === 'symmetric'
    ? [input.sourceObjectId, input.targetObjectId].sort()
    : [input.sourceObjectId, input.targetObjectId];
  return `${direction}:${endpoints[0]}:${relation}:${endpoints[1]}`;
}

function node(id: string, sourceId: string, nodeKey: string, label: string, kind: WorldMemoryNode['kind'], weight: number, metadata: Record<string, unknown> = {}): WorldMemoryNode {
  return { id, sourceId, nodeKey, label, kind, weight, metadata };
}

function edge(id: string, sourceId: string, sourceNodeKey: string, targetNodeKey: string, relation: WorldMemoryEdge['relation'], weight: number, metadata: Record<string, unknown> = {}): WorldMemoryEdge {
  return { id, sourceId, sourceNodeKey, targetNodeKey, relation, weight, metadata };
}

export function extractWorldMemoryEntities(text: string, extra: string[] = []) {
  const labels = new Set<string>();
  const addLabel = (value: string, maxLength = 96) => {
    // Capitalized phrase extraction can otherwise bridge sentence boundaries
    // (for example, "Muzaffarabad. Last"), creating high-degree phantom
    // entities and relations. Preserve the valid endpoint on either side while
    // dropping sentence-leading prose. Explicit structured objects bypass this
    // heuristic and are handled by their typed object projection.
    value.split(SENTENCE_FRAGMENT_BOUNDARY).forEach((segment, index) => {
      const candidate = (index > 0 ? segment.replace(SENTENCE_FRAGMENT_LEADER, '') : segment)
        .replace(/^(?:But|And|Or|Yet)\s+/i, '');
      const label = sanitizeWorldMemoryLabel(candidate, maxLength);
      if (label) labels.add(label);
    });
  };
  extra.forEach((value) => addLabel(value));
  const tickerMatches = (text.match(/\$[A-Z][A-Z0-9.]{1,9}\b/g) || []) as string[];
  const handleMatches = (text.match(/@[A-Za-z0-9_]{3,32}\b/g) || []) as string[];
  const cveMatches = (text.match(/\bCVE-\d{4}-\d{4,}\b/gi) || []) as string[];
  const phraseMatches = (text.match(/\b[A-Z][a-zA-Z0-9&._/-]*(?:\s+[A-Z][a-zA-Z0-9&._/-]*){0,5}\b/g) || []) as string[];
  tickerMatches.forEach((match) => addLabel(match));
  handleMatches.forEach((match) => addLabel(match));
  cveMatches.forEach((match) => addLabel(match.toUpperCase()));
  let phraseCount = 0;
  for (const match of phraseMatches) {
    if (phraseCount >= 40) break;
    const phrase = match.trim();
    if (phrase.length <= 3 || STOP_ENTITY_LABEL.test(phrase)) continue;
    const before = labels.size;
    addLabel(phrase);
    if (labels.size > before) phraseCount += 1;
  }
  return [...labels].slice(0, 80);
}

export function extractWorldMemoryFrameworks(text: string) {
  return FRAMEWORK_PATTERNS
    .filter((entry) => entry.pattern.test(text))
    .map((entry) => entry.label);
}

export function buildWorldMemoryGraph(input: {
  sourceId: string;
  title: string;
  sourceApp: string;
  sourceKind: string;
  scopeKey: string;
  projectId?: string | null;
  datasetId?: string | null;
  text: string;
  tags: string[];
  labels?: string[];
  entities: string[];
  chunkIds: string[];
  metadata?: Record<string, unknown>;
}) {
  const metadata = asRecord(input.metadata) || {};
  const readableTitle = deriveReadableWorldMemoryTitle({
    title: input.title,
    sourceApp: input.sourceApp,
    sourceKind: input.sourceKind as WorldMemoryIngestRequest['sourceKind'],
    metadata,
  }, input.text);
  const nodes = new Map<string, WorldMemoryNode>();
  const edges: WorldMemoryEdge[] = [];
  const sourceKey = `source:${input.sourceId}`;
  const rowId = (prefix: 'wmnode' | 'wmedge', value: string) => `${prefix}_${stableHash(`${input.sourceId}|${value}`).slice(0, 20)}`;
  const addNode = (next: WorldMemoryNode) => { nodes.set(next.nodeKey, next); return next; };
  const addEdge = (next: WorldMemoryEdge) => { edges.push(next); return next; };
  const sourceMetadata = {
    sourceKind: input.sourceKind,
    rawTitle: input.title,
    displayTitle: readableTitle,
    sourceApp: input.sourceApp,
    datasetId: input.datasetId || null,
  };
  addNode(node(rowId('wmnode', sourceKey), input.sourceId, sourceKey, readableTitle, 'source', 1, sourceMetadata));

  for (const chunkId of input.chunkIds) {
    const chunkKey = `chunk:${chunkId}`;
    addNode(node(rowId('wmnode', chunkKey), input.sourceId, chunkKey, `Chunk ${chunkId.slice(-6)}`, 'chunk', 0.8, { sourceTitle: readableTitle }));
    addEdge(edge(rowId('wmedge', `${sourceKey}|contains|${chunkKey}`), input.sourceId, sourceKey, chunkKey, 'contains', 0.8, { reason: 'The source contains this text chunk.', sourceTitle: readableTitle }));
  }

  const appKey = stableNodeKey('app', input.sourceApp);
  addNode(node(rowId('wmnode', appKey), input.sourceId, appKey, input.sourceApp, 'app', 0.65));
  addEdge(edge(rowId('wmedge', `${sourceKey}|from_app|${appKey}`), input.sourceId, sourceKey, appKey, 'from_app', 0.65, { reason: `${readableTitle} was captured from ${input.sourceApp}.`, sourceTitle: readableTitle }));

  const scopeKey = stableNodeKey('scope', input.scopeKey);
  addNode(node(rowId('wmnode', scopeKey), input.sourceId, scopeKey, input.scopeKey, 'scope', 0.6));
  addEdge(edge(rowId('wmedge', `${sourceKey}|in_scope|${scopeKey}`), input.sourceId, sourceKey, scopeKey, 'in_scope', 0.6, { reason: `Scope assigned during ingestion: ${input.scopeKey}.`, sourceTitle: readableTitle }));

  if (input.projectId) {
    const projectKey = stableNodeKey('project', input.projectId);
    addNode(node(rowId('wmnode', projectKey), input.sourceId, projectKey, input.projectId, 'project', 0.6));
    addEdge(edge(rowId('wmedge', `${sourceKey}|in_project|${projectKey}`), input.sourceId, sourceKey, projectKey, 'in_project', 0.6, { reason: `Project assignment: ${input.projectId}.`, sourceTitle: readableTitle }));
  }

  if (input.datasetId) {
    const datasetKey = stableNodeKey('dataset', input.datasetId);
    addNode(node(rowId('wmnode', datasetKey), input.sourceId, datasetKey, input.datasetId, 'dataset', 0.74, { sourceTitle: readableTitle }));
    addEdge(edge(rowId('wmedge', `${sourceKey}|in_dataset|${datasetKey}`), input.sourceId, sourceKey, datasetKey, 'in_dataset', 0.74, { reason: `Dataset membership: ${input.datasetId}.`, sourceTitle: readableTitle }));
  }

  const frameworks = extractWorldMemoryFrameworks(input.text);
  for (const rawTag of [...input.tags, ...(input.labels || []), ...frameworks].slice(0, 64)) {
    const tag = sanitizeWorldMemoryLabel(rawTag, 80);
    if (!tag) continue;
    const tagKey = stableNodeKey(frameworks.includes(tag) ? 'framework' : 'tag', tag);
    const tagKind = frameworks.includes(tag) ? 'framework' : 'tag';
    addNode(node(rowId('wmnode', tagKey), input.sourceId, tagKey, tag, tagKind, 0.68, { sourceTitle: readableTitle }));
    addEdge(edge(rowId('wmedge', `${sourceKey}|tagged_with|${tagKey}`), input.sourceId, sourceKey, tagKey, frameworks.includes(tag) ? 'uses_framework' : 'tagged_with', 0.68, { reason: frameworks.includes(tag) ? `${readableTitle} references the ${tag} framework.` : `${readableTitle} is tagged with ${tag}.`, sourceTitle: readableTitle }));
  }

  const structuredObjects = extractStructuredWorldMemoryObjects(metadata);
  const objectNodeKeys = new Map<string, string>();
  const entities = extractWorldMemoryEntities(input.text, [
    ...input.entities,
    ...(input.labels || []),
  ]).filter((label) => !structuredObjects.some((object) => normalizeWorldMemoryObjectLabel(object.label) === normalizeWorldMemoryObjectLabel(label))).slice(0, 96);
  const entityNodeKeys: string[] = [];
  for (const entity of entities) {
    const inferredType = inferWorldMemoryEntityType(entity);
    const entityKind = inferredType === 'location' ? 'location' : 'entity';
    const entityKey = stableNodeKey(entityKind, entity);
    entityNodeKeys.push(entityKey);
    addNode(node(rowId('wmnode', entityKey), input.sourceId, entityKey, entity, entityKind, 0.85, { sourceTitle: readableTitle, inferredType }));
    addEdge(edge(rowId('wmedge', `${sourceKey}|mentions|${entityKey}`), input.sourceId, sourceKey, entityKey, 'mentions', 0.85, { reason: `${readableTitle} mentions ${entity}.`, sourceTitle: readableTitle }));
  }

  const structuredEvent = structuredObjects.find((object) => object.kind === 'event');
  const shouldCreateEventNode = !structuredEvent && /feed|event|wire|news|flash|global/i.test(`${input.sourceKind} ${input.sourceApp} ${input.scopeKey}`);
  // Structured events are the canonical relationship hub. Previously they
  // disabled the fallback event but left mentions/locations attached to the
  // non-rendered source node, which caused those useful links to disappear.
  let eventKey = structuredEvent ? stableNodeKey('event', structuredEvent.label) : '';
  if (shouldCreateEventNode && !isGenericWorldMemoryTitle(readableTitle)) {
    eventKey = stableNodeKey('event', readableTitle);
    addNode(node(rowId('wmnode', eventKey), input.sourceId, eventKey, readableTitle, 'event', 0.94, {
      sourceTitle: readableTitle,
      rawTitle: input.title,
      eventKey: stableHash(readableTitle.toLowerCase()).slice(0, 20),
    }));
    addEdge(edge(rowId('wmedge', `${sourceKey}|describes_event|${eventKey}`), input.sourceId, sourceKey, eventKey, 'describes_event', 0.92, {
      reason: `This source describes the event “${readableTitle}”.`,
      sourceTitle: readableTitle,
    }));
    entityNodeKeys.forEach((entityKey) => {
      const entityLabel = nodes.get(entityKey)?.label || 'entity';
      const evidence = scoreWorldMemoryMention(input.text, readableTitle, entityLabel);
      addEdge(edge(rowId('wmedge', `${eventKey}|mentions|${entityKey}`), input.sourceId, eventKey, entityKey, 'mentions', evidence.confidence, {
        reason: `The event “${readableTitle}” mentions ${entityLabel}.`,
        sourceTitle: readableTitle,
        evidenceMethod: 'text_mention',
        evidenceCount: Math.max(1, evidence.mentionCount),
        ...evidence,
      }));
    });
  }

  structuredObjects.forEach((object) => {
    const objectKey = stableNodeKey(object.kind, object.label);
    objectNodeKeys.set(object.id, objectKey);
    addNode(node(rowId('wmnode', objectKey), input.sourceId, objectKey, object.label, object.kind, object.kind === 'event' ? 0.96 : 0.9, {
      ...(object.metadata || {}),
      sourceTitle: readableTitle,
      objectId: object.id,
      objectType: object.type,
      summary: object.summary,
      tags: object.tags,
      confidence: object.confidence,
      lat: object.lat,
      lng: object.lng,
    }));
    const relation: WorldMemoryEdge['relation'] = object.kind === 'event'
      ? 'describes_event'
      : object.kind === 'location'
        ? 'located_at'
        : object.kind === 'identifier'
          ? 'has_identifier'
          : 'mentions';
    addEdge(edge(rowId('wmedge', `${sourceKey}|${relation}|${objectKey}`), input.sourceId, sourceKey, objectKey, relation, 0.86, {
      reason: object.summary || `${readableTitle} includes ${object.type} “${object.label}”.`,
      sourceTitle: readableTitle,
      confidence: object.confidence,
      objectId: object.id,
    }));
    if (object.kind === 'event' && eventKey && objectKey !== eventKey) {
      addEdge(edge(rowId('wmedge', `${eventKey}|same_event_as|${objectKey}`), input.sourceId, eventKey, objectKey, 'same_event_as', 0.74, {
        reason: `Structured event object “${object.label}” was extracted from the same source event as “${readableTitle}”.`,
        sourceTitle: readableTitle,
      }));
    }
  });

  if (structuredEvent && eventKey) {
    entityNodeKeys.forEach((entityKey) => {
      const entityLabel = nodes.get(entityKey)?.label || 'entity';
      const evidence = scoreWorldMemoryMention(input.text, structuredEvent.label, entityLabel);
      addEdge(edge(rowId('wmedge', `${eventKey}|mentions|${entityKey}`), input.sourceId, eventKey, entityKey, 'mentions', evidence.confidence, {
        reason: `The event “${structuredEvent.label}” mentions ${entityLabel}.`,
        sourceTitle: readableTitle,
        evidenceMethod: 'structured_event_context',
        evidenceCount: Math.max(1, evidence.mentionCount),
        ...evidence,
      }));
    });
  }

  const locations = extractWorldMemoryLocations({ metadata, text: input.text });
  locations.forEach((location, index) => {
    const locationKey = stableNodeKey('location', location.label);
    objectNodeKeys.set(location.id, locationKey);
    addNode(node(rowId('wmnode', locationKey), input.sourceId, locationKey, location.label, 'location', 0.9, {
      sourceTitle: readableTitle,
      lat: location.lat,
      lng: location.lng,
      address: location.address,
      confidence: location.confidence,
      category: location.category,
      notes: location.notes,
    }));
    const fromKey = eventKey || sourceKey;
    addEdge(edge(rowId('wmedge', `${fromKey}|located_at|${locationKey}|${index}`), input.sourceId, fromKey, locationKey, 'located_at', 0.84, {
      reason: location.notes || `${readableTitle} is associated with location ${location.label}.`,
      sourceTitle: readableTitle,
      lat: location.lat,
      lng: location.lng,
      confidence: location.confidence,
    }));
  });

  extractStructuredWorldMemoryLinks(metadata).forEach((linkRecord) => {
    const sourceRef = String(linkRecord.sourceId || linkRecord.source || linkRecord.from || linkRecord.left || '');
    const targetRef = String(linkRecord.targetId || linkRecord.target || linkRecord.to || linkRecord.right || '');
    const sourceLabel = structuredLinkEndpointLabel(linkRecord, ['sourceName', 'sourceLabel', 'fromName', 'leftLabel'], sourceRef);
    const targetLabel = structuredLinkEndpointLabel(linkRecord, ['targetName', 'targetLabel', 'toName', 'rightLabel'], targetRef);
    const sourceKind = structuredLinkEndpointKind(linkRecord, ['sourceType', 'sourceKind', 'fromType', 'leftType']);
    const targetKind = structuredLinkEndpointKind(linkRecord, ['targetType', 'targetKind', 'toType', 'rightType']);
    const sourceKey = objectNodeKeys.get(sourceRef)
      || objectNodeKeys.get(sourceLabel)
      || (sourceLabel ? stableNodeKey(sourceKind, sourceLabel) : '');
    const targetKey = objectNodeKeys.get(targetRef)
      || objectNodeKeys.get(targetLabel)
      || (targetLabel ? stableNodeKey(targetKind, targetLabel) : '');
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    if (sourceLabel && !nodes.has(sourceKey)) {
      addNode(node(rowId('wmnode', sourceKey), input.sourceId, sourceKey, sourceLabel, sourceKind, 0.84, {
        sourceTitle: readableTitle,
        inferredFromLink: true,
      }));
    }
    if (targetLabel && !nodes.has(targetKey)) {
      addNode(node(rowId('wmnode', targetKey), input.sourceId, targetKey, targetLabel, targetKind, 0.84, {
        sourceTitle: readableTitle,
        inferredFromLink: true,
      }));
    }
    const relation = relationFromStructuredLink(linkRecord.type || linkRecord.label || linkRecord.relation);
    const label = textField(linkRecord, ['label', 'type', 'relation'], 120) || relation.replace(/_/g, ' ');
    const evidenceSpans = Array.isArray(linkRecord.evidenceSpans)
      ? linkRecord.evidenceSpans.map((value) => sanitizeWorldMemoryLabel(value, 500)).filter(Boolean).slice(0, 8)
      : [];
    const reason = textField(linkRecord, ['evidence', 'reason', 'summary', 'description'], 500)
      || evidenceSpans[0]
      || `${label}: ${sourceLabel || sourceRef} → ${targetLabel || targetRef}.`;
    addEdge(edge(rowId('wmedge', `${sourceKey}|${relation}|${targetKey}|${label}`), input.sourceId, sourceKey, targetKey, relation, Math.max(0.25, Math.min(1, numberField(linkRecord, ['confidence']) || 0.78)), {
      reason,
      label,
      sourceTitle: readableTitle,
      confidence: numberField(linkRecord, ['confidence']),
      evidenceIds: Array.isArray(linkRecord.evidenceIds) ? linkRecord.evidenceIds : undefined,
      evidenceSpans,
      status: textField(linkRecord, ['status'], 60) || undefined,
      epistemicStatus: textField(linkRecord, ['epistemicStatus', 'modality', 'status'], 60) || 'asserted',
      modality: textField(linkRecord, ['modality'], 60) || undefined,
      polarity: textField(linkRecord, ['polarity'], 30) || undefined,
      mechanism: textField(linkRecord, ['mechanism'], 500) || undefined,
      alternativeCauses: Array.isArray(linkRecord.alternativeCauses) ? linkRecord.alternativeCauses.map(String).slice(0, 8) : undefined,
      confounders: Array.isArray(linkRecord.confounders) ? linkRecord.confounders.map(String).slice(0, 8) : undefined,
      validFrom: textField(linkRecord, ['validFrom'], 80) || undefined,
      validTo: textField(linkRecord, ['validTo'], 80) || undefined,
    }));
  });

  const connectionEndpoints = asRecord(metadata.connectionEndpoints);
  if (connectionEndpoints) {
    const sourceName = textField(connectionEndpoints, ['sourceName'], 120);
    const targetName = textField(connectionEndpoints, ['targetName'], 120);
    if (sourceName && targetName) {
      const sourceEntityKey = stableNodeKey('entity', sourceName);
      const targetEntityKey = stableNodeKey('entity', targetName);
      addNode(node(rowId('wmnode', sourceEntityKey), input.sourceId, sourceEntityKey, sourceName, 'entity', 0.92, { sourceTitle: readableTitle }));
      addNode(node(rowId('wmnode', targetEntityKey), input.sourceId, targetEntityKey, targetName, 'entity', 0.92, { sourceTitle: readableTitle }));
      const label = textField(connectionEndpoints, ['label', 'type', 'relation'], 120) || 'linked to';
      const reason = textField(connectionEndpoints, ['evidence', 'reason'], 360) || `Entity DB connection: ${sourceName} ${label} ${targetName}.`;
      addEdge(edge(rowId('wmedge', `${sourceEntityKey}|linked_to|${targetEntityKey}|${label}`), input.sourceId, sourceEntityKey, targetEntityKey, 'linked_to', Math.max(0.25, Math.min(1, numberField(connectionEndpoints, ['confidence']) || 0.82)), {
        reason,
        label,
        sourceTitle: readableTitle,
        confidence: numberField(connectionEndpoints, ['confidence']),
        status: textField(connectionEndpoints, ['status'], 60) || undefined,
      }));
    }
  }
  if (!eventKey && !structuredEvent) {
    for (let left = 0; left < Math.min(entities.length, 16); left += 1) {
      for (let right = left + 1; right < Math.min(entities.length, 16); right += 1) {
        const evidence = scoreWorldMemoryCoOccurrence(input.text, entities[left], entities[right]);
        if (!evidence) continue;
        const leftKey = stableNodeKey('entity', entities[left]);
        const rightKey = stableNodeKey('entity', entities[right]);
        addEdge(edge(rowId('wmedge', `${leftKey}|co|${rightKey}`), input.sourceId, leftKey, rightKey, 'co_occurs_with', evidence.confidence, {
          reason: `${entities[left]} and ${entities[right]} appear within ${evidence.minimumDistance} characters in “${readableTitle}”.`,
          sourceTitle: readableTitle,
          evidenceMethod: 'textual_proximity',
          evidenceCount: Math.min(evidence.leftMentions, evidence.rightMentions),
          ...evidence,
        }));
      }
    }
  }

  return { nodes: [...nodes.values()], edges };
}

export function summarizeWorldMemoryText(text: string, max = 240) {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  // Whole sentences only; a chunk that opens mid-sentence shows from its first complete one, or no preview.
  return oneLine.length > max ? sentencesWithin(oneLine, max) : oneLine;
}
