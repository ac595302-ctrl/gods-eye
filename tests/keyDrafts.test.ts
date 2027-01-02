import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { acknowledgeKeyFields, pendingKeyEdits } from '../src/platform/keyDrafts';

const submitted = { first: 'a', second: 'b' };
const current = { first: 'a', second: 'replacement', third: 'added' };
assert.deepEqual(pendingKeyEdits(current, submitted), { second: 'replacement', third: 'added' });
assert.deepEqual(pendingKeyEdits(current, current), {});
const dom = new JSDOM('<form><input type="password" name="first"><input type="password" name="second"><input type="password" name="third"></form>');
const form = dom.window.document.forms[0];
const fields = Array.from(form.querySelectorAll('input'));
fields.forEach(field => { field.value = current[field.name as keyof typeof current]; });
assert.equal(acknowledgeKeyFields(form, submitted), true);
assert.deepEqual(fields.map(field => field.value), ['', 'replacement', 'added']);
assert.equal(acknowledgeKeyFields(form, current), false);
assert.ok(fields.every(field => !field.value));
dom.window.close();
