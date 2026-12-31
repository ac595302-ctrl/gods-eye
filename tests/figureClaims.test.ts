import assert from 'node:assert/strict';
import { figureClaims, figureInText, figuresIn, sentencesWithFigures } from '../src/shared/figureClaims';

const answer = `December 1, 2026 reports gave death tolls ranging from at least 50 to at least 224.
| Reported death toll | Outlet |
| --- | --- |
| At least 50 | [Associated Press](https://apnews.com/a), which also reported dozens missing |
| At least 118 | [El País](https://elpais.com/b), citing coast guard sources |
| More than 100 | Al Jazeera [C2] |
Officials met at 10:30 on 3 December.`;
const claims = figureClaims(answer, [{ id: 'C2', url: 'https://aljazeera.com/c', author: 'Al Jazeera' }]);
assert.deepEqual(claims.map(item => [item.figure, item.label, item.url]), [['50', 'Associated Press', 'https://apnews.com/a'], ['118', 'El País', 'https://elpais.com/b'], ['100', 'Al Jazeera', 'https://aljazeera.com/c']],
  'each figure with the article in its row; the first sentence links nothing, dates and times are not figures');
assert.deepEqual(figuresIn('On Dec 1 2026, 3 people and 125,000 files; 12% rose; 1.5 million left. 1. Next'), ['3', '125,000', '12%', '1.5 million']);
assert.equal(figureInText('224', 'At least 224 people died, a Senegalese official said.').found, true);
assert.equal(figureInText('224', 'At least 2240 people died.').found, false, 'a longer number is another number');
assert.equal(figureInText('22', 'At least 224 people died.').found, false);
assert.equal(figureInText('125,000', 'about 125000 files were taken').found, true);
assert.equal(figureInText('125,000', 'about 125,000 files').sentence, 'about 125,000 files');
assert.equal(figureInText('12%', 'Prices rose 12 percent in a year.').found, true);
assert.equal(figureInText('1.5 million', 'Some 1.5 million people fled.').found, true);
assert.equal(figureInText('1.5 million', 'Some 1.5 billion dollars.').found, false);
assert.match(figureInText('50', 'Boat capsizes off Mauritania. At least 50 are dead and dozens missing. Rescue goes on.').sentence!, /^At least 50 are dead and dozens missing\.$/);
console.log('Figure claims: figures paired with their articles and found in the article text.');

// Paragraphs stay apart, and a sentence glued to the one before it ("Mauritania.More") still starts at its own first word.
const glued = figureInText('100', 'Senegalese boat capsizes near Mauritania.More than 100 people have died, officials said. Rescue continues.');
assert.equal(glued.sentence, 'More than 100 people have died, officials said.');
const paragraphs = figureInText('224', 'Simi Jolaoso - Africa Correspondent\nAt least 224 people have died after the boat capsized. Families mourn.');
assert.equal(paragraphs.sentence, 'At least 224 people have died after the boat capsized.');
console.log('Figure claims: sentences start at their own first word, inside one paragraph.');

// Sentences that state figures, in order, without dates or years counted as figures.
const lede = sentencesWithFigures('Updated December 1, 2026.\nAt least 224 people have died after the boat capsized. Families mourn in Bargny. Of the 395 people on board, only 171 survived.');
assert.deepEqual(lede.map(item => item.figures), [['224'], ['395', '171']]);
console.log('Figure claims: the sentences that state figures, in reading order.');
assert.deepEqual(sentencesWithFigures('"Our daughter was born there," Nozomi, 32, said. Officials counted 45 arrests on Monday.').map(item => item.figures), [['45']]);
