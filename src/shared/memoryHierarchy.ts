/** Unified Memory hierarchy contract (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md).
 *
 * A sub-entity is its own canonical record. A hierarchy edge is a relation in intel_world_memory_relations with
 * source_object_id = child and target_object_id = parent, a registered scheme, an optional validity window, a source
 * and a review state. This module holds the scheme registry and the pure rules (windows, roll-up). It has no server
 * imports, so UI and server code read the same contract. */

export const MEMORY_HIERARCHY_CONTRACT_VERSION = 'memory-hierarchy-v1';

export type HierarchyRelationType = 'part_of' | 'located_within' | 'member_of' | 'subsidiary_of' | 'classified_under' | 'issued_by';
export type HierarchyFamily =
  | 'place' | 'organization' | 'military_operational' | 'infrastructure' | 'event'
  | 'document' | 'construct' | 'grouping' | 'classification' | 'instrument' | 'affiliation';
export type HierarchyEndpointKind = 'entity' | 'event' | 'location' | 'evidence' | 'dataset' | 'claim' | 'identifier' | 'source';

export interface HierarchySchemeSpec {
  scheme: string;
  label: string;
  relationType: HierarchyRelationType;
  family: HierarchyFamily;
  /** 'one': at most one accepted parent per child in this scheme at any instant. */
  parents: 'one' | 'many';
  /** True when a parent's children may partition it, so additive measures can roll up with declared coverage. */
  partition: boolean;
  childKinds: HierarchyEndpointKind[];
  parentKinds: HierarchyEndpointKind[];
  /** Descriptive level vocabulary, child level names in this scheme. */
  levels?: string[];
}

const PLACE: HierarchyEndpointKind[] = ['location', 'entity'];
const ORG: HierarchyEndpointKind[] = ['entity'];
const ANY_RECORD: HierarchyEndpointKind[] = ['entity', 'event', 'location', 'evidence', 'dataset'];

const scheme = (spec: HierarchySchemeSpec) => spec;

/** Registered schemes. A suffixed scheme (`industry_classification:naics`, `topic_taxonomy:news`) uses its base entry. */
export const HIERARCHY_SCHEMES: Record<string, HierarchySchemeSpec> = {
  admin: scheme({ scheme: 'admin', label: 'Administrative division', relationType: 'part_of', family: 'place', parents: 'one', partition: true,
    childKinds: PLACE, parentKinds: PLACE, levels: ['country', 'region', 'district', 'locality', 'sublocality'] }),
  placement: scheme({ scheme: 'placement', label: 'Located within', relationType: 'located_within', family: 'place', parents: 'many', partition: false,
    // Events keep the existing located_at assertion; scope reads join it to a place and its descendants.
    childKinds: ['location', 'entity'], parentKinds: PLACE }),
  organization: scheme({ scheme: 'organization', label: 'Organizational unit', relationType: 'part_of', family: 'organization', parents: 'one', partition: true,
    childKinds: ORG, parentKinds: ORG, levels: ['government', 'ministry', 'agency', 'company', 'division', 'brand', 'facility'] }),
  corporate_control: scheme({ scheme: 'corporate_control', label: 'Subsidiary', relationType: 'subsidiary_of', family: 'organization', parents: 'many', partition: false,
    childKinds: ORG, parentKinds: ORG }),
  military_command: scheme({ scheme: 'military_command', label: 'Military command chain', relationType: 'part_of', family: 'organization', parents: 'one', partition: true,
    childKinds: ORG, parentKinds: ORG, levels: ['command', 'army', 'corps', 'division', 'brigade', 'regiment', 'battalion', 'unit'] }),
  military_operational: scheme({ scheme: 'military_operational', label: 'Operational attachment', relationType: 'part_of', family: 'military_operational', parents: 'one', partition: false,
    childKinds: ORG, parentKinds: ORG }),
  infrastructure: scheme({ scheme: 'infrastructure', label: 'Infrastructure component', relationType: 'part_of', family: 'infrastructure', parents: 'one', partition: true,
    childKinds: ['entity', 'location'], parentKinds: ['entity', 'location'], levels: ['network', 'line', 'segment', 'station', 'grid', 'plant', 'unit', 'port', 'terminal'] }),
  event: scheme({ scheme: 'event', label: 'Sub-event', relationType: 'part_of', family: 'event', parents: 'one', partition: true,
    childKinds: ['event'], parentKinds: ['event'], levels: ['war', 'campaign', 'battle', 'election', 'constituency_result', 'disaster'] }),
  document: scheme({ scheme: 'document', label: 'Document section', relationType: 'part_of', family: 'document', parents: 'one', partition: false,
    childKinds: ['evidence'], parentKinds: ['evidence'] }),
  dataset: scheme({ scheme: 'dataset', label: 'Dataset part', relationType: 'part_of', family: 'document', parents: 'one', partition: false,
    childKinds: ['dataset', 'evidence'], parentKinds: ['dataset', 'evidence'], levels: ['dataset', 'table', 'indicator'] }),
  construct: scheme({ scheme: 'construct', label: 'Construct part', relationType: 'part_of', family: 'construct', parents: 'one', partition: false,
    childKinds: ['evidence'], parentKinds: ['evidence'], levels: ['scene', 'construct', 'assembly', 'part'] }),
  operator_branch: scheme({ scheme: 'operator_branch', label: 'Child of', relationType: 'part_of', family: 'grouping', parents: 'many', partition: false,
    childKinds: ANY_RECORD, parentKinds: ANY_RECORD }),
  grouping: scheme({ scheme: 'grouping', label: 'Grouping member', relationType: 'member_of', family: 'grouping', parents: 'many', partition: false,
    childKinds: ANY_RECORD, parentKinds: ['entity', 'location'] }),
  index_membership: scheme({ scheme: 'index_membership', label: 'Index constituent', relationType: 'member_of', family: 'grouping', parents: 'many', partition: false,
    childKinds: ['entity'], parentKinds: ['entity'] }),
  topic_taxonomy: scheme({ scheme: 'topic_taxonomy', label: 'Sub-topic', relationType: 'classified_under', family: 'classification', parents: 'one', partition: false,
    childKinds: ['entity'], parentKinds: ['entity'] }),
  industry_classification: scheme({ scheme: 'industry_classification', label: 'Industry classification', relationType: 'classified_under', family: 'classification', parents: 'one', partition: false,
    childKinds: ['entity'], parentKinds: ['entity'], levels: ['sector', 'industry_group', 'industry', 'sub_industry', 'company'] }),
  instrument_issuer: scheme({ scheme: 'instrument_issuer', label: 'Issuer', relationType: 'issued_by', family: 'instrument', parents: 'one', partition: false,
    childKinds: ['entity'], parentKinds: ['entity'] }),
  // A person is affiliated with an organisation, or holds an office in a government body; never a part of it
  // (news program pass 2, 4 Dec 2026). Many parents, each with its own validity window (a term, a tenure).
  affiliation: scheme({ scheme: 'affiliation', label: 'Affiliated with', relationType: 'member_of', family: 'affiliation', parents: 'many', partition: false,
    childKinds: ['entity'], parentKinds: ['entity'], levels: ['founder', 'leader', 'executive', 'board_member', 'employee', 'member', 'advisor'] }),
  government_office: scheme({ scheme: 'government_office', label: 'Holds office in', relationType: 'member_of', family: 'affiliation', parents: 'many', partition: false,
    childKinds: ['entity'], parentKinds: ['entity'], levels: ['head_of_state', 'head_of_government', 'minister', 'legislator', 'judge', 'official', 'diplomat'] }),
};

export const HIERARCHY_RELATION_TYPES: HierarchyRelationType[] = ['part_of', 'located_within', 'member_of', 'subsidiary_of', 'classified_under', 'issued_by'];
export const HIERARCHY_FAMILIES: HierarchyFamily[] = ['place', 'organization', 'military_operational', 'infrastructure', 'event', 'document', 'construct', 'grouping', 'classification', 'instrument', 'affiliation'];
export const HIERARCHY_MAX_DEPTH = 16;

/** Scheme IDs are lower-case words; an optional `:system` suffix names a classification system or taxonomy. */
const SCHEME_PATTERN = /^[a-z][a-z0-9_]{1,40}(?::[a-z0-9][a-z0-9_.-]{0,60})?$/;

export function hierarchySchemeSpec(value: unknown): HierarchySchemeSpec | null {
  const text = String(value || '').trim();
  if (!SCHEME_PATTERN.test(text)) return null;
  const base = text.split(':')[0];
  const spec = HIERARCHY_SCHEMES[base];
  if (!spec) return null;
  if (text !== base && spec.family !== 'classification') return null;
  return text === base ? spec : { ...spec, scheme: text };
}

export function hierarchySchemesForFamilies(families: HierarchyFamily[]) {
  return Object.values(HIERARCHY_SCHEMES).filter(spec => families.includes(spec.family)).map(spec => spec.scheme);
}

/** True when `scheme` (possibly suffixed) belongs to one of `allowed` (exact or base match). */
export function hierarchySchemeAllowed(scheme: string, allowed: string[] | undefined) {
  if (!allowed?.length) return true;
  const base = scheme.split(':')[0];
  return allowed.some(entry => entry === scheme || entry === base);
}

// ---------------------------------------------------------------- validity windows

export type ValidityPrecision = 'day' | 'month' | 'year' | 'instant' | 'unknown';

/** Normalizes a stated boundary to a sortable ISO string. 'YYYY' and 'YYYY-MM' expand to the first day; the
 * precision is returned so the original statement is not lost. Returns null for an empty value. */
export function normalizeHierarchyBoundary(value: unknown): { value: string; precision: ValidityPrecision } | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (/^\d{4}$/.test(text)) return { value: `${text}-01-01`, precision: 'year' };
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return { value: `${text}-01`, precision: 'month' };
  if (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text)) {
    if (Number.isNaN(Date.parse(text + 'T00:00:00Z')) || new Date(text+'T00:00:00Z').toISOString().slice(0,10)!==text) throw hierarchyError(400, 'hierarchy_invalid_window', 'Invalid date: ' + text);
    return { value: text, precision: 'day' };
  }
  const parsed = Date.parse(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text) && !Number.isNaN(parsed)) return { value: new Date(parsed).toISOString(), precision: 'instant' };
  throw hierarchyError(400, 'hierarchy_invalid_window', 'A validity boundary must be YYYY, YYYY-MM, YYYY-MM-DD or an ISO date-time: ' + text.slice(0, 40));
}

/** '' means unbounded on that side. Windows are [from, to). */
export function hierarchyWindowCovers(from: string | null | undefined, to: string | null | undefined, asOf: string) {
  return (!from || from <= asOf) && (!to || asOf < to);
}

export function intersectHierarchyWindows(a: { from: string; to: string }, b: { from: string; to: string }) {
  const from = !a.from ? b.from : !b.from ? a.from : (a.from > b.from ? a.from : b.from);
  const to = !a.to ? b.to : !b.to ? a.to : (a.to < b.to ? a.to : b.to);
  if (from && to && from >= to) return null;
  return { from, to };
}

export function hierarchyWindowsOverlap(a: { from: string; to: string }, b: { from: string; to: string }) {
  return intersectHierarchyWindows(a, b) !== null;
}

export function hierarchyError(statusCode: number, code: string, message: string, details: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), { statusCode, code, ...details });
}

// ---------------------------------------------------------------- reads

export interface HierarchyDescendantOptions {
  families?: HierarchyFamily[];
  schemes?: string[];
  maxDepth?: number;
  /** ISO date or date-time; default is now. */
  asOf?: string;
  /** Disputed edges are kept out of the closure; this walks them too and labels the matches. */
  includeDisputed?: boolean;
  limit?: number;
  /** Scope reads only: with several families, also expand each member in the other families (the counties of a
   * metro area, then the cities within them). Closure rows never mix families; this composes them at read time. */
  composeFamilies?: boolean;
}

/** A scope is the record alone unless descendants are asked for explicitly. */
export interface HierarchyScope {
  objectId: string;
  includeDescendants?: boolean | HierarchyDescendantOptions;
}

export interface HierarchyScopeMatch {
  objectId: string;
  via: 'self' | 'descendant';
  depth: number;
  ancestorId: string;
  schemes: string[];
  disputed?: boolean;
}

export interface HierarchyNodeView {
  objectId: string;
  label: string;
  kind: string;
  subtype: string;
  depth: number;
  schemes: string[];
  level?: string | null;
  disputed?: boolean;
}

export interface HierarchyLinkView {
  relationId: string;
  childId: string;
  childLabel: string;
  parentId: string;
  parentLabel: string;
  relationType: string;
  scheme: string;
  family: HierarchyFamily | null;
  validFrom: string | null;
  validTo: string | null;
  validityPrecision: { from: ValidityPrecision | null; to: ValidityPrecision | null };
  level: string | null;
  status: string;
  epistemicStatus: string;
  disputed: boolean;
  /** Window covers the read's asOf. */
  current: boolean;
  originSourceId: string | null;
  basis: string | null;
  ownershipShare?: number | null;
  weight?: number | null;
  competingParentRelationId?: string | null;
  revision: number;
}

export type HierarchyClosureSource = 'index' | 'recursive_fallback';

// ---------------------------------------------------------------- roll-up

/** additive: counts, amounts, population. semi_additive: stocks, additive across children at one instant only.
 * non_additive: ratios, rates, percentages, averages, prices, indexes, medians. Undeclared is non_additive. */
export type MeasureAggregation = 'additive' | 'semi_additive' | 'non_additive';

export interface HierarchyMeasure {
  key: string;
  unit: string;
  /** Period the values describe: a year, a quarter, a date or an instant. */
  period: string;
  aggregation?: MeasureAggregation;
  currency?: string | null;
}

export interface HierarchyMeasureValue {
  objectId: string;
  value: number;
  unit: string;
  period: string;
  currency?: string | null;
  sourceId?: string | null;
  observationId?: string | null;
}

export interface HierarchyCoverage {
  childLevel?: string | null;
  complete: boolean;
  /** Number of children the coverage source says make up the parent at asOf. */
  expectedCount: number;
  asOf?: string | null;
  sourceId: string;
}

export type HierarchyRollupResult =
  | { kind: 'derived_rollup'; status: 'complete'; parentId: string; scheme: string; measure: HierarchyMeasure; value: number; childCount: number;
      inputs: HierarchyMeasureValue[]; coverage: HierarchyCoverage; parentValue: HierarchyMeasureValue | null; note: string }
  | { kind: 'derived_rollup'; status: 'incomplete' | 'not_additive' | 'not_partition' | 'no_coverage' | 'unit_mismatch';
      parentId: string; scheme: string; measure: HierarchyMeasure; value: null; reason: string;
      missingChildIds: string[]; mismatchedChildIds: string[]; parentValue: HierarchyMeasureValue | null };

/** Pure roll-up rule. `children` are the parent's accepted direct children in `scheme` at the measure period. A
 * roll-up is derived, never written over the parent's own value; when both exist both are returned. */
export function computeHierarchyRollup(input: {
  parentId: string;
  scheme: string;
  partition: boolean;
  measure: HierarchyMeasure;
  coverage: HierarchyCoverage | null;
  childIds: string[];
  values: HierarchyMeasureValue[];
}): HierarchyRollupResult {
  const { parentId, scheme, measure } = input;
  const parentValue = input.values.find(value => value.objectId === parentId && sameBasis(value, measure)) || null;
  const fail = (status: Exclude<HierarchyRollupResult['status'], 'complete'>, reason: string, missing: string[] = [], mismatched: string[] = []): HierarchyRollupResult =>
    ({ kind: 'derived_rollup', status, parentId, scheme, measure, value: null, reason, missingChildIds: missing, mismatchedChildIds: mismatched, parentValue });
  const aggregation = measure.aggregation || 'non_additive';
  if (aggregation === 'non_additive') return fail('not_additive', `${measure.key} is not additive (ratios, rates, averages and prices never sum).`);
  if (!input.partition) return fail('not_partition', `The ${scheme} scheme does not partition its parents (groupings and placements overlap), so children are never summed.`);
  const coverage = input.coverage;
  if (!coverage || !coverage.complete || !coverage.sourceId) return fail('no_coverage', 'The parent has no cited statement that its children are complete.');
  const childIds = [...new Set(input.childIds)].filter(id => id !== parentId);
  if (childIds.length !== coverage.expectedCount) {
    return fail('incomplete', `The coverage source lists ${coverage.expectedCount} children; Memory holds ${childIds.length} accepted children for this period.`);
  }
  const byChild = new Map<string, HierarchyMeasureValue[]>();
  for (const value of input.values) if (value.objectId !== parentId) byChild.set(value.objectId, [...(byChild.get(value.objectId) || []), value]);
  const inputs: HierarchyMeasureValue[] = [];
  const missing: string[] = [];
  const mismatched: string[] = [];
  for (const childId of childIds) {
    const candidates = byChild.get(childId) || [];
    const match = candidates.filter(value => sameBasis(value, measure) && Number.isFinite(value.value));
    if (match.length === 1) inputs.push(match[0]);
    else if (match.length > 1) mismatched.push(childId);
    else if (candidates.length) mismatched.push(childId);
    else missing.push(childId);
  }
  if (mismatched.length) return fail('unit_mismatch', 'Some children have values in another unit, currency or period, or more than one value.', missing, mismatched);
  if (missing.length) return fail('incomplete', `${missing.length} of ${childIds.length} children have no value for ${measure.period}.`, missing);
  const total = inputs.reduce((sum, value) => sum + value.value, 0);
  return { kind: 'derived_rollup', status: 'complete', parentId, scheme, measure, value: total, childCount: inputs.length, inputs, coverage, parentValue,
    note: parentValue ? 'The parent also has its own sourced value; both are shown. A difference reflects coverage, definitions or revisions.' : 'Derived from the children; the parent has no own value for this period.' };
}

function sameBasis(value: HierarchyMeasureValue, measure: HierarchyMeasure) {
  return value.unit === measure.unit && value.period === measure.period && (value.currency || null) === (measure.currency || null);
}

/** Reader wording for each hierarchy relation, from the child's side (`parents`) and the parent's side (`children`).
 * Every screen that lists a record's parents or children uses these words, so a grouping (`member_of`, such as a
 * World Bank income group) is never shown as containment (`part_of`, such as a state within a country). */
export const HIERARCHY_RELATION_WORDS: Record<HierarchyRelationType, { parents: string; children: string }> = {
  part_of: { parents: 'Part of', children: 'Contains' },
  located_within: { parents: 'Located in', children: 'Located here' },
  member_of: { parents: 'Member of', children: 'Members' },
  subsidiary_of: { parents: 'Subsidiary of', children: 'Subsidiaries' },
  classified_under: { parents: 'Classified under', children: 'Includes' },
  issued_by: { parents: 'Issued by', children: 'Issues' },
};
const RELATION_ORDER = Object.keys(HIERARCHY_RELATION_WORDS) as HierarchyRelationType[];
/** People are affiliated with organisations or hold offices in government bodies: their own words, after Members. */
const SCHEME_WORDS: Record<string, { parents: string; children: string }> = {
  affiliation: { parents: 'Affiliated with', children: 'Affiliated people' },
  government_office: { parents: 'Holds office in', children: 'Office holders' },
};

export interface HierarchyLinkGroup<T> { relationType: HierarchyRelationType | null; label: string; links: T[] }

/** Splits hierarchy links into one labelled group per relation, in a fixed order (containment first). A link whose
 * scheme is not registered keeps a group of its own, named by its scheme, instead of borrowing another relation's words. */
export function groupHierarchyLinks<T extends { scheme: string }>(links: T[], side: 'parents' | 'children'): HierarchyLinkGroup<T>[] {
  const groups = new Map<string, HierarchyLinkGroup<T>>();
  for (const link of links) {
    const spec = hierarchySchemeSpec(link.scheme);
    const relationType = spec?.relationType ?? null;
    const words = spec ? SCHEME_WORDS[spec.scheme] : undefined;
    const key = words ? 'scheme:' + spec!.scheme : relationType || 'scheme:' + link.scheme;
    const group = groups.get(key) || { relationType, label: words ? words[side] : relationType ? HIERARCHY_RELATION_WORDS[relationType][side] : `Linked (${link.scheme || 'unknown scheme'})`, links: [] };
    group.links.push(link);
    groups.set(key, group);
  }
  const rank = (group: HierarchyLinkGroup<T>) => group.relationType ? RELATION_ORDER.indexOf(group.relationType) : RELATION_ORDER.length;
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}
