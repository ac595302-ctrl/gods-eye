import assert from 'node:assert/strict';
import { populationColumn, populationColumnScale } from '../src/features/world-map/runtime/populationColumns';
import { CATEGORY_MODELS } from '../src/features/world-map/runtime/categoryModelSpecs';

assert.equal(populationColumn(10_000, 40_000).heightMetres, 2800);
assert.equal(populationColumn(10_000, 10_000).heightMetres, 2800);
assert.equal(populationColumn(10_000, 40_000).shade, .5);
assert.equal(populationColumn(10_000, 10_000).shade, 1);
assert.match(populationColumnScale, /300 \+ 2\.5 × people\^0\.75/);
assert.match(populationColumnScale, /Shading uses the square root/);
assert.ok(CATEGORY_MODELS.population_column.basis.note.includes(populationColumnScale));
console.log('Fixed population height and view-relative shading passed.');
