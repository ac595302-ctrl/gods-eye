import assert from 'node:assert/strict';

// Joining very small sheets (22 Dec 2026). With few rows, and both sides changing the same ones, nobody can tell a row
// that was typed over from one taken out and another put in. What is ticked for the person must never put a figure in the
// row of another quay; an uncertain place is left to them. Many invented sheets, each with rows known by who they are.
const { joinOriginal } = await import('../src/platform/studio/originals/shared/joinOriginal');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
type Doc = ReturnType<typeof emptySheetDocument>;
type Row = { id: number; name: string; depth: number };
let seed = Number(process.env.SEED ?? 3), ids = 0, figures = 0;
const pick = (count: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % count; };
const row = (): Row => ({ id: ids++, name: `Quay ${ids}${'abcdefgh'[pick(8)]}`, depth: ++figures });
const sheet = (rows: Row[], id: string): Doc => { const doc = emptySheetDocument(id, 'Depths'); rows.forEach((item, at) => { doc.sheets[0].cells[`A${at + 1}`] = { v: item.name }; doc.sheets[0].cells[`B${at + 1}`] = { v: item.depth }; }); return doc; };
const edited = (rows: Row[]): Row[] => {
  const out = rows.map(item => ({ ...item }));
  for (let n = 0; n <= pick(3); n++) {
    const what = pick(8), at = out.length ? pick(out.length) : 0;
    if (what < 4 && out.length) out[at].depth = ++figures; else if (what === 4 && out.length) out[at].name = `Pier ${++figures}`; else if (what < 7) out.splice(pick(out.length + 1), 0, row()); else if (out.length > 1) out.splice(at, 1);
  }
  return out;
};
let wrong = 0, joins = 0, ticked = 0, left = 0, first = '';
for (let round = 0; round < 4_000; round++) {
  const base = Array.from({ length: 2 + pick(6) }, row), mine = edited(base), theirs = edited(base), known = new Map<string, number>(), depths = new Map<number, Set<number>>();
  for (const item of [...base, ...mine, ...theirs]) { known.set(item.name, item.id); (depths.get(item.id) ?? depths.set(item.id, new Set()).get(item.id)!).add(item.depth); }
  const joined = joinOriginal('sheet', sheet(base, 'd'), sheet(mine, 'd'), sheet(theirs, 'd')), chosen = new Set(joined.items.filter(item => !item.off).map(item => item.id));
  joins++; ticked += chosen.size; left += joined.items.length - chosen.size;
  const { cells } = (joined.take(chosen) as Doc).sheets[0];
  for (let at = 1; at <= 20; at++) {
    const name = cells[`A${at}`]?.v, depth = cells[`B${at}`]?.v;
    if (typeof name !== 'string' || typeof depth !== 'number' || depths.get(known.get(name)!)!.has(depth)) continue;
    wrong++; const show = (rows: Row[]) => rows.map(item => `${item.name}=${item.depth}`).join(' '); first ||= `base ${show(base)} | mine ${show(mine)} | theirs ${show(theirs)} | row ${at} says ${name}=${depth}`;
    break;
  }
}
console.log(`${joins} joins, ${ticked} changes ticked, ${left} left to the person, ${wrong} with a figure in the wrong row. ${first}`);
assert.equal(wrong, 0);
assert.ok(ticked > joins, 'most changes still need no work from the person');
