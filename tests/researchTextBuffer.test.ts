import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createResearchTextBuffer, RESEARCH_UI_TEXT_LIMIT } from '../src/features/ask-ai/ui/research/researchTextBuffer';

function fixture() {
  let sequence = 0;
  const scheduled = new Map<number, () => void>();
  const output: string[] = [];
  const buffer = createResearchTextBuffer(text => output.push(text), {
    schedule(callback) { const id = ++sequence; scheduled.set(id, callback); return id as unknown as ReturnType<typeof setTimeout>; },
    cancel(timer) { scheduled.delete(timer as unknown as number); },
  });
  return { buffer, output, scheduled, tick() { const work = [...scheduled.values()]; scheduled.clear(); work.forEach(callback => callback()); } };
}

test('thousands of single-code-unit fragments batch losslessly on one owned cadence', () => {
  const f = fixture();
  const text = 'Geografía 🌍\n'.repeat(3000);
  for (let i = 0; i < text.length; i++) f.buffer.append(text[i]);
  assert.equal(f.scheduled.size, 1, 'continuous fragments do not postpone or multiply the timer');
  assert.deepEqual(f.output, []);
  f.tick();
  assert.deepEqual(f.output, [text]);
  f.buffer.append('tail');
  f.buffer.close();
  assert.equal(f.output.join(''), text + 'tail');
  assert.equal(f.scheduled.size, 0);
});

test('final/error/cancel/teardown close flushes once and retires every scheduled callback', () => {
  for (const reason of ['final', 'error', 'cancel', 'teardown']) {
    const f = fixture();
    f.buffer.append(`pending ${reason} 🌍`);
    f.buffer.close(); f.buffer.close(); f.buffer.append('late ignored'); f.tick();
    assert.deepEqual(f.output, [`pending ${reason} 🌍`]);
    assert.equal(f.scheduled.size, 0);
  }
});

test('the existing UI cap applies across flushes and a new run has independent ownership', () => {
  const f = fixture();
  f.buffer.append('x'.repeat(RESEARCH_UI_TEXT_LIMIT - 3)); f.tick();
  f.buffer.append('abcdef'); f.buffer.close();
  assert.equal(f.output.join(''), 'x'.repeat(RESEARCH_UI_TEXT_LIMIT - 3) + 'abc');
  const next = fixture(); next.buffer.append('next'); next.buffer.close();
  assert.equal(next.output.join(''), 'next');
});
