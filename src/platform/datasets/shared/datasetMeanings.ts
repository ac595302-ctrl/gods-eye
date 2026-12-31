import {
  ENTITY_KIND_LABELS, PLACE_MATCH_LABELS, columnMeaningLabel,
  type ColumnRole, type ColumnType, type EntityKind, type EntityScheme, type PlaceMatch,
} from './datasetVocabulary';
import type { DatasetColumn } from './datasetContract';

/**
 * What a column means to the other features, as people choose it (F-407, plan section 12): the choices in the order a
 * column menu shows them, the words for each, and how a choice changes a column. One vocabulary for the live data views
 * in Analytics and the tables of a Sheet. No validator, so a view can load it without the request schemas.
 */

/** A column's meaning as a Sheet table keeps it (no name, type or ID: those are the table's own). */
export type ColumnMeaning = Pick<DatasetColumn, 'role' | 'unit' | 'direction' | 'place' | 'entity'>;

/** What a column means, as one choice in the column menu. */
export type Meaning =
  | { role: Exclude<ColumnRole, 'place' | 'entity'> }
  | { role: 'place'; match: PlaceMatch }
  | { role: 'entity'; kind: EntityKind; scheme: EntityScheme };

export const MEANING_GROUPS: Array<{ label: string; choices: Array<{ label: string; meaning: Meaning; hint: string }> }> = [
  { label: 'Values', choices: [
    { label: 'Number', meaning: { role: 'measure' }, hint: 'Counted, summed and charted' },
    { label: 'Category', meaning: { role: 'dimension' }, hint: 'Groups rows, such as a region or a status' },
    { label: 'Time', meaning: { role: 'time' }, hint: 'When the row happened' },
    { label: 'Note', meaning: { role: 'note' }, hint: 'Free text, kept as written' },
  ] },
  { label: 'Places', choices: [
    { label: 'Port or location code', meaning: { role: 'place', match: 'un-locode' }, hint: 'Such as NLRTM; puts rows on World Map' },
    { label: 'Country', meaning: { role: 'place', match: 'country' }, hint: 'A name or a two-letter code' },
    { label: 'Airport code', meaning: { role: 'place', match: 'iata' }, hint: 'Three letters, such as AMS' },
    { label: 'Place name', meaning: { role: 'place', match: 'name' }, hint: 'Matched only when the name is clear' },
    { label: 'Latitude', meaning: { role: 'latitude' }, hint: 'With a Longitude column, an exact point' },
    { label: 'Longitude', meaning: { role: 'longitude' }, hint: 'With a Latitude column, an exact point' },
  ] },
  { label: 'Things', choices: [
    { label: ENTITY_KIND_LABELS.organization, meaning: { role: 'entity', kind: 'organization', scheme: 'name' }, hint: 'Linked to Neural Map by name or registry number' },
    { label: ENTITY_KIND_LABELS.vessel, meaning: { role: 'entity', kind: 'vessel', scheme: 'name' }, hint: 'By name, IMO or MMSI number' },
    { label: ENTITY_KIND_LABELS.instrument, meaning: { role: 'entity', kind: 'instrument', scheme: 'ticker' }, hint: 'By ticker or FIGI' },
    { label: ENTITY_KIND_LABELS.facility, meaning: { role: 'entity', kind: 'facility', scheme: 'name' }, hint: 'A terminal, plant or site' },
    { label: ENTITY_KIND_LABELS.person, meaning: { role: 'entity', kind: 'person', scheme: 'name' }, hint: 'Kept private to models by default' },
  ] },
  { label: 'Other', choices: [{ label: 'Not used', meaning: { role: 'none' }, hint: 'Kept, but no feature reads it' }] },
];

export const SCHEMES_FOR: Readonly<Record<EntityKind, EntityScheme[]>> = {
  organization: ['name', 'lei', 'cik', 'ticker'], vessel: ['name', 'imo', 'mmsi'], instrument: ['ticker', 'figi', 'name'],
  facility: ['name'], person: ['name'], other: ['name'],
};
export const SCHEME_LABELS: Readonly<Record<EntityScheme, string>> = { name: 'Name', imo: 'IMO number', mmsi: 'MMSI number', lei: 'LEI', cik: 'CIK', ticker: 'Ticker', figi: 'FIGI' };
export const TYPE_LABELS: Readonly<Record<ColumnType, string>> = { number: 'Number', text: 'Text', boolean: 'Yes or no', date: 'Date', datetime: 'Date and time' };
export const UNIT_SUGGESTIONS = ['USD', 'EUR', 'GBP', 'JPY', 'CNY', '%', 't', 'kt', 'TEU', 'bbl', 'km', 'nmi', 'kn', 'MW', 'count'];

export const meaningOf = (column: Pick<DatasetColumn, 'role' | 'place' | 'entity'>): Meaning =>
  column.role === 'place' ? { role: 'place', match: column.place?.match ?? 'name' }
    : column.role === 'entity' ? { role: 'entity', kind: column.entity?.kind ?? 'other', scheme: column.entity?.scheme ?? 'name' }
      : { role: column.role };

export const sameMeaning = (a: Meaning, b: Meaning) => a.role === b.role
  && (a.role !== 'place' || (b.role === 'place' && a.match === b.match))
  && (a.role !== 'entity' || (b.role === 'entity' && a.kind === b.kind));

/** The stored type a meaning needs; a meaning that holds any text keeps the column's type. */
export function typeFor(meaning: Meaning, current: ColumnType): ColumnType {
  if (meaning.role === 'measure' || meaning.role === 'latitude' || meaning.role === 'longitude') return 'number';
  if (meaning.role === 'time') return current === 'datetime' ? 'datetime' : 'date';
  if (meaning.role === 'place' || meaning.role === 'entity' || meaning.role === 'dimension') return current === 'boolean' ? 'boolean' : 'text';
  return current === 'number' && meaning.role === 'note' ? 'text' : current;
}

export function applyMeaning<T extends Pick<DatasetColumn, 'role' | 'type' | 'place' | 'entity' | 'unit' | 'direction'>>(column: T, meaning: Meaning): T {
  const next = { ...column, role: meaning.role, type: typeFor(meaning, column.type) } as T;
  delete next.place; delete next.entity;
  if (meaning.role === 'place') next.place = { match: meaning.match };
  if (meaning.role === 'entity') next.entity = { kind: meaning.kind, scheme: meaning.scheme };
  if (meaning.role !== 'measure') { delete next.unit; delete next.direction; }
  return next;
}

export const meaningText = (column: Pick<DatasetColumn, 'role' | 'place' | 'entity' | 'unit'> & { name?: string }) => {
  const label = column.role === 'place' && column.place ? PLACE_MATCH_LABELS[column.place.match].replace(/^./, letter => letter.toUpperCase()) : columnMeaningLabel(column);
  const scheme = column.role === 'entity' && column.entity && column.entity.scheme !== 'name' ? ` · ${SCHEME_LABELS[column.entity.scheme]}` : '';
  return label + scheme + (column.unit && !column.name?.includes(`(${column.unit})`) ? ` · ${column.unit}` : '');
};

/** A meaning as one text, for a list's value: "measure", "place:un-locode", "entity:vessel:imo". */
export function meaningKey(meaning: Meaning): string {
  if (meaning.role === 'place') return `place:${meaning.match}`;
  if (meaning.role === 'entity') return `entity:${meaning.kind}:${meaning.scheme}`;
  return meaning.role;
}
export function meaningFromKey(key: string): Meaning | null {
  for (const group of MEANING_GROUPS) for (const choice of group.choices) {
    if (meaningKey(choice.meaning) === key) return choice.meaning;
    // Another way to identify the same kind of thing (an IMO number instead of a name).
    if (choice.meaning.role === 'entity' && key.startsWith(`entity:${choice.meaning.kind}:`)) {
      const scheme = key.slice(`entity:${choice.meaning.kind}:`.length) as EntityScheme;
      if (SCHEMES_FOR[choice.meaning.kind].includes(scheme)) return { ...choice.meaning, scheme };
    }
  }
  return null;
}
