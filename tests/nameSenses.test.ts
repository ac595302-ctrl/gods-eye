import assert from 'node:assert/strict';
import { separateNameSenses, phraseUse } from '../src/platform/memory/server/search/nameSenses';

// A short name that is also part of longer, different names is separated from them using the corpus itself:
// how the phrase is used in sentence-case text, meaning vectors and established names. No names are listed.
const dim = 16;
const around = (axis: number, jitter: number) => { const v = new Float32Array(dim); v[axis] = 1; v[(axis + 3) % dim] = jitter; const n = Math.hypot(...v); return v.map((x) => x / n); };
const vectors = new Map<string, Float32Array>();
const docs = [
  { id: 'epl1', title: 'Why are Liverpool struggling for Premier League goals?', text: 'Liverpool have scored fewer goals in the Premier League this season.', v: around(0, 0.10) },
  { id: 'ipl1', title: 'Indian Premier League Stands Alone at the Top', text: 'The Indian Premier League remains the only Asia Pacific sports property priced at...', v: around(5, 0.05) },
  { id: 'epl2', title: 'When is Premier League sacking season?', text: 'Managers in the Premier League face the sack around Christmas.', v: around(0, 0.20) },
  { id: 'noise', title: "Sunday's Premier League fixtures", text: "Sunday's Premier League fixtures include Arsenal against Chelsea.", v: around(0, 0.15) },
  { id: 'epl3', title: 'Arteta becomes Premier League highest-paid boss', text: 'Arsenal manager signs a new deal in the Premier League.', v: around(0, 0.05) },
  { id: 'epl4', title: 'Best volley in Premier League history', text: 'Fans vote for the best volley in the Premier League.', v: around(0, 0.25) },
  { id: 'ipl2', title: 'IPL auction dates announced', text: 'The Indian Premier League auction will be held in December.', v: around(5, 0.15) },
  { id: 'epl5', title: 'Pochettino and Premier League relegation', text: 'Can he keep the club in the Premier League?', v: around(0, 0.12) },
];
for (const doc of docs) vectors.set(doc.id, doc.v);
const established = (name: string) => (name === 'Indian Premier League' ? 4 : 1);
const result = separateNameSenses('Premier League', docs, (id) => vectors.get(id), established);
assert.deepEqual(result.order.slice(-2), ['ipl1', 'ipl2'], 'the other league follows the asked one, keeping its own order');
assert.deepEqual(result.order.slice(0, 6), ['epl1', 'epl2', 'noise', 'epl3', 'epl4', 'epl5'], 'the asked name keeps its ranking');
assert.deepEqual(result.senses.map((sense) => [sense.label, sense.count, sense.asked]), [['Premier League', 6, true], ['Indian Premier League', 2, false]]);
assert.equal(result.senseOf.get('noise'), undefined, "a same-topic qualifier (Sunday's) is not another sense");

// A result that only repeats a Title Case headline joins the established sense containing its full name.
const headline = { id: 'ipl3', title: 'Indian Premier League Stands Alone at the Top', text: 'Indian Premier League Stands Alone at the Top Yahoo Finance', v: around(5, 0.1) };
vectors.set(headline.id, headline.v);
const withHeadline = separateNameSenses('Premier League', [headline, ...docs], (id) => vectors.get(id), established);
assert.equal(withHeadline.senseOf.get('ipl3'), 'Indian Premier League'); assert.equal(withHeadline.order.at(-3), 'ipl3');

// Without vectors, a longer name needs two results and an established name.
const noVectors = separateNameSenses('Premier League', docs, () => undefined, established);
assert.deepEqual(noVectors.senses.map((sense) => sense.label), ['Premier League', 'Indian Premier League']);
assert.deepEqual(separateNameSenses('Premier League', docs, () => undefined, () => 1).senses, [], 'not established: kept together');

// A category phrase used mostly inside longer names (instances, not other things) is left as ranked.
const prix = ['Singapore', 'Las Vegas', 'Bahrain', 'Qatar'].map((place, i) => ({ id: 'gp' + i, title: `${place} Grand Prix highlights`, text: `Highlights from the ${place} Grand Prix.` }));
const category = separateNameSenses('Grand Prix', [...prix, { id: 'gp9', title: 'Grand Prix calendar', text: 'The Grand Prix calendar grows.' }], () => undefined, () => 9);
assert.deepEqual(category.order, ['gp0', 'gp1', 'gp2', 'gp3', 'gp9']); assert.deepEqual(category.senses, []);

// Descriptive queries are not names: no change.
const plain = separateNameSenses('air traffic radar failure', [{ id: 'a', title: 'air traffic failure', text: 'radar failure grounded flights' }, { id: 'b', title: 'radar', text: 'air traffic' }]);
assert.deepEqual(plain.order, ['a', 'b']); assert.deepEqual(plain.senses, []);

// Qualifiers come from sentence-case text only, and years or dotted abbreviations are not qualifiers.
assert.deepEqual(phraseUse('The 2027 World Cup draw', ['World', 'Cup'], true).names, []);
assert.deepEqual(phraseUse("The Women's World Cup final", ['World', 'Cup'], true).names, ["Women's World Cup"]);
assert.deepEqual(phraseUse('Rugby World Cup Highlights', ['World', 'Cup'], false).names, [], 'Title Case headlines are not read for qualifiers');
console.log('Name sense tests passed.');
