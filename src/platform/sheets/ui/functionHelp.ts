import type { HelpEntry } from './functionHelpData';

/** Argument hints while a formula is written (F-407 C1c-3g), as both suites show them: the syntax of the function the
 * caret is in, with the argument being written marked, and what that argument is. Pure, so it is tested without a
 * browser; the descriptions (functionHelpData) load with the editor in a chunk of their own. */

/** Functions the files keep inside formulas (A1#, @) that people do not write by name: the function list leaves them out. */
export const INTERNAL_FUNCTIONS: ReadonlySet<string> = new Set(['ANCHORARRAY', 'SINGLE']);

export type FunctionHelpTable = {
  entries: Readonly<Record<string, HelpEntry>>;
  shared: Readonly<Record<string, string>>;
  free: Readonly<Record<string, { min: number; max: number }>>;
};
export const loadFunctionHelp = (): Promise<FunctionHelpTable> =>
  import('./functionHelpData').then(data => ({ entries: data.FUNCTION_HELP, shared: data.ARGUMENTS, free: data.FREE_SYNTAX }));

// ---------- syntax ----------

/** group: 0 for a required argument; arguments left out together share a number. */
export type SyntaxParam = { name: string; optional: boolean; group: number };
/** repeat: the last group repeats (from its first argument, size arguments long). */
export type Syntax = { params: SyntaxParam[]; repeat: { from: number; size: number } | null };

/** Reads "lookup_value, table_array, [range_lookup]" and "number1, [number2], …". */
export function parseSyntax(text: string): Syntax {
  const params: SyntaxParam[] = [];
  let repeat: Syntax['repeat'] = null;
  const items: string[] = [];
  let depth = 0, start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '[') depth += 1;
    else if (char === ']') depth -= 1;
    else if (char === ',' && depth === 0) { items.push(text.slice(start, index).trim()); start = index + 1; }
  }
  const last = text.slice(start).trim();
  if (last) items.push(last);
  let group = 0, lastFrom = -1, lastSize = 0;
  for (const item of items) {
    if (repeat) throw new Error(`"…" must end the syntax: ${text}`);
    if (item === '…') {
      if (lastFrom < 0) throw new Error(`Nothing to repeat: ${text}`);
      repeat = { from: lastFrom, size: lastSize };
    } else if (item.startsWith('[') && item.endsWith(']')) {
      group += 1;
      const names = item.slice(1, -1).split(',').map(name => name.trim());
      lastFrom = params.length; lastSize = names.length;
      for (const name of names) params.push({ name, optional: true, group });
    } else {
      if (!/^[A-Za-z_][\w']*$/.test(item)) throw new Error(`Not an argument name: "${item}" in ${text}`);
      lastFrom = params.length; lastSize = 1;
      params.push({ name: item, optional: false, group: 0 });
    }
  }
  return { params, repeat };
}

const parsed = new Map<string, Syntax>();
const syntaxOf = (entry: HelpEntry) => {
  let syntax = parsed.get(entry[0]);
  if (!syntax) { syntax = parseSyntax(entry[0]); parsed.set(entry[0], syntax); }
  return syntax;
};

/** The fewest and most arguments a syntax allows (Infinity when the last group repeats). */
export const syntaxBounds = (syntax: Syntax) => ({
  min: syntax.params.filter(param => !param.optional).length,
  max: syntax.repeat ? Infinity : syntax.params.length,
});

/** The argument at a position, the repeated ones numbered on: number5, criteria_range3. */
export function paramAt(syntax: Syntax, index: number): (SyntaxParam & { round: number }) | null {
  if (index < syntax.params.length) return { ...syntax.params[index], round: 0 };
  if (!syntax.repeat) return null;
  const { from, size } = syntax.repeat;
  const step = index - from;
  const round = Math.floor(step / size);
  const param = syntax.params[from + (step % size)];
  return { ...param, name: numbered(param.name, round), round };
}
const numbered = (name: string, extra: number) => {
  const match = /^(.*?)(\d+)$/.exec(name);
  return match ? `${match[1]}${Number(match[2]) + extra}` : name;
};

/** What an argument is: the function's own words, then the meaning many functions share. */
export function describeArgument(table: FunctionHelpTable, entry: HelpEntry, name: string): string | null {
  const base = name.replace(/\d+$/, '');
  return entry[2]?.[name] ?? entry[2]?.[base] ?? table.shared[name] ?? table.shared[base] ?? null;
}

// ---------- the call at the caret ----------

const NAME_START = /[A-Za-z_\\]/;
const NAME_PART = /[A-Za-z0-9_.\\]/;
const stripPrefix = (name: string) => name.replace(/^(_xlfn\.|_xlws\.)+/i, '').toUpperCase();

/** The innermost function call the caret is in, and which of its arguments (from 0). Strings, quoted sheet names,
 * structured references and array constants keep their commas; brackets without a name keep theirs (A1,B1 there is
 * one area list). Null outside a formula or a call. */
export function callAt(text: string, caret: number): { name: string; argument: number; open: number } | null {
  if (!text.startsWith('=')) return null;
  const end = Math.max(0, Math.min(caret, text.length));
  type Frame = { name: string | null; argument: number; open: number };
  const stack: Frame[] = [];
  let at = 1;
  while (at < end) {
    const char = text[at];
    if (char === '"' || char === "'") {
      // A string or a quoted sheet name; a doubled quote stays inside. The caret may be inside it.
      let next = at + 1;
      while (next < end) {
        if (text[next] === char) {
          if (text[next + 1] === char && next + 1 < end) { next += 2; continue; }
          next += 1;
          break;
        }
        next += 1;
      }
      at = next;
      continue;
    }
    if (char === '[') {
      let depth = 0, next = at;
      for (; next < end; next += 1) {
        if (text[next] === '[') depth += 1;
        else if (text[next] === ']') { depth -= 1; if (depth === 0) { next += 1; break; } }
      }
      at = next;
      continue;
    }
    if (NAME_START.test(char)) {
      let next = at + 1;
      while (next < end && NAME_PART.test(text[next])) next += 1;
      if (next < end && text[next] === '(') {
        stack.push({ name: stripPrefix(text.slice(at, next)), argument: 0, open: next });
        at = next + 1;
      } else {
        at = next;
      }
      continue;
    }
    if (char === '(' || char === '{') stack.push({ name: null, argument: 0, open: at });
    else if (char === ')' || char === '}') stack.pop();
    else if (char === ',') { const top = stack.at(-1); if (top) top.argument += 1; }
    at += 1;
  }
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const frame = stack[index];
    if (frame.name) return { name: frame.name, argument: frame.argument, open: frame.open };
  }
  return null;
}

// ---------- the hint ----------

export type HintSegment = { text: string; kind: 'name' | 'param' | 'current' | 'mark' };
export type FormulaHint = {
  name: string;
  segments: HintSegment[];
  summary: string;
  /** The argument being written, with what it is; null for a function with no arguments or a free syntax. */
  current: { name: string; about: string } | null;
  /** Said when the call has more arguments than the function takes. */
  tooMany: string | null;
  /** One line for a screen reader. */
  spoken: string;
};

const countText = (min: number, max: number) => {
  if (max === 0) return 'no arguments';
  if (min === max) return `${min} ${min === 1 ? 'argument' : 'arguments'}`;
  return max === min + 1 ? `${min} or ${max} arguments` : `${min} to ${max} arguments`;
};

export function formulaHint(table: FunctionHelpTable, text: string, caret: number): FormulaHint | null {
  const call = callAt(text, caret);
  if (!call) return null;
  const entry = table.entries[call.name];
  if (!entry) return null;
  const [syntaxText, summary] = entry;
  if (table.free[call.name]) {
    return { name: call.name, segments: [{ text: call.name, kind: 'name' }, { text: `(${syntaxText})`, kind: 'mark' }], summary, current: null, tooMany: null, spoken: `${call.name}: ${summary}` };
  }
  const syntax = syntaxOf(entry);
  const segments: HintSegment[] = [{ text: call.name, kind: 'name' }, { text: '(', kind: 'mark' }];
  const bounds = syntaxBounds(syntax);
  const at = paramAt(syntax, call.argument);
  // The listed arguments, then each repeated group up to the one being written.
  let shown = syntax.params.length;
  if (syntax.repeat && at && call.argument >= syntax.params.length) {
    const { from, size } = syntax.repeat;
    shown = from + (at.round + 1) * size;
  }
  // Arguments left out together share one pair of brackets: [criteria_range2, criteria2].
  let openGroup: number | null = null;
  for (let index = 0; index < shown; index += 1) {
    const param = paramAt(syntax, index)!;
    const group = param.optional ? param.group * 10_000 + param.round : null;
    if (openGroup !== null && group !== openGroup) { segments.push({ text: ']', kind: 'mark' }); openGroup = null; }
    if (index > 0) segments.push({ text: ', ', kind: 'mark' });
    if (group !== null && openGroup === null) { segments.push({ text: '[', kind: 'mark' }); openGroup = group; }
    segments.push({ text: param.name, kind: index === call.argument ? 'current' : 'param' });
  }
  if (openGroup !== null) segments.push({ text: ']', kind: 'mark' });
  if (syntax.repeat) segments.push({ text: ', …', kind: 'mark' });
  segments.push({ text: ')', kind: 'mark' });

  if (!at) {
    const tooMany = `${call.name} takes ${countText(bounds.min, bounds.max)}.`;
    return { name: call.name, segments, summary, current: null, tooMany: syntax.params.length ? tooMany : null, spoken: `${call.name}: ${syntax.params.length ? tooMany : summary}` };
  }
  const about = describeArgument(table, entry, at.name) ?? '';
  const of = Number.isFinite(bounds.max) ? ` of ${bounds.max}` : '';
  return {
    name: call.name, segments, summary, current: { name: at.name, about }, tooMany: null,
    spoken: `${call.name}, argument ${call.argument + 1}${of}: ${at.name}${at.optional ? ', can be left out' : ''}. ${about}`,
  };
}
