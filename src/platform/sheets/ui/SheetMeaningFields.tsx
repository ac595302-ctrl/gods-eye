import type { EntityScheme } from '../../datasets/shared/datasetVocabulary';
import {
  MEANING_GROUPS, SCHEMES_FOR, SCHEME_LABELS, UNIT_SUGGESTIONS, meaningFromKey, meaningKey, meaningOf, meaningText, sameMeaning,
  type ColumnMeaning, type Meaning,
} from '../../datasets/shared/datasetMeanings';
import { cleanMeaning } from '../shared/sheetMeanings';

/** What a table column means, as controls (F-407 C1d-2): the choice (Number, Category, Time, Note, a kind of place, a
 * kind of thing, Not used), then for a number its unit and which way is better, for a thing how it is identified. One
 * set of controls for a table column's menu and the Column meanings dialog, with the words the live datasets use. */

const CHOICES = MEANING_GROUPS.flatMap(group => group.choices);

/** The list choice a meaning is (any way of identifying a thing is the same choice). */
export const choiceOf = (meaning: ColumnMeaning) => CHOICES.find(choice => sameMeaning(choice.meaning, meaningOf(meaning)));

/** A new choice from the list; a number keeps its unit and direction. */
function chosen(current: ColumnMeaning, next: Meaning): ColumnMeaning {
  return cleanMeaning({
    role: next.role,
    ...(next.role === 'place' ? { place: { match: next.match } } : {}),
    ...(next.role === 'entity' ? { entity: { kind: next.kind, scheme: next.scheme } } : {}),
    ...(next.role === 'measure' ? { unit: current.unit, direction: current.direction } : {}),
  });
}

type Props = {
  meaning: ColumnMeaning;
  onChange(next: ColumnMeaning): void;
  /** The list's accessible name ("This column is", or the column's name in the dialog). */
  label: string;
  /** Unique per instance: names the list of unit suggestions. */
  idBase: string;
};

export function SheetMeaningFields({ meaning, onChange, label, idBase }: Props) {
  const current = meaningOf(meaning);
  const choice = choiceOf(meaning);
  const schemes = current.role === 'entity' ? SCHEMES_FOR[current.kind] : [];
  return (
    <div className="ge-sheet-meaning-fields">
      <select aria-label={label} value={choice ? meaningKey(choice.meaning) : 'other'}
        onChange={event => { const next = meaningFromKey(event.target.value); if (next) onChange(chosen(meaning, next)); }}>
        {!choice && <option value="other">{meaningText(meaning)}</option>}
        {MEANING_GROUPS.map(group => (
          <optgroup key={group.label} label={group.label}>
            {group.choices.map(item => <option key={item.label} value={meaningKey(item.meaning)}>{item.label}</option>)}
          </optgroup>
        ))}
      </select>
      {current.role === 'entity' && schemes.length > 1 && (
        <label className="ge-sheet-meaning-field">
          <span>Identified by</span>
          <select value={current.scheme} onChange={event => onChange(chosen(meaning, { ...current, scheme: event.target.value as EntityScheme }))}>
            {schemes.map(scheme => <option key={scheme} value={scheme}>{SCHEME_LABELS[scheme]}</option>)}
          </select>
        </label>
      )}
      {meaning.role === 'measure' && (
        <div className="ge-sheet-meaning-row">
          <label className="ge-sheet-meaning-field">
            <span>Unit</span>
            {/* Kept as typed while typing (a unit can hold a space); trimmed when it is kept. */}
            <input type="text" list={`${idBase}-units`} value={meaning.unit ?? ''} maxLength={40} placeholder="None" spellCheck={false}
              onChange={event => onChange({ ...meaning, unit: event.target.value || undefined })} />
          </label>
          <label className="ge-sheet-meaning-field">
            <span>Higher is</span>
            <select value={meaning.direction ?? 'neutral'} onChange={event => onChange({ ...meaning, direction: event.target.value as ColumnMeaning['direction'] })}>
              <option value="neutral">Neither</option>
              <option value="up-good">Better</option>
              <option value="up-bad">Worse</option>
            </select>
          </label>
          <datalist id={`${idBase}-units`}>{UNIT_SUGGESTIONS.map(unit => <option key={unit} value={unit} />)}</datalist>
        </div>
      )}
    </div>
  );
}
