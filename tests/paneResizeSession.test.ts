import assert from 'node:assert/strict';
import { createPaneResizeSession } from '../src/features/global-feed/runtime/paneResizeSession';

function fixture() {
  const handlers = new Map<string, (event: any) => void>(), frames = new Map<number, () => void>();
  const previews: number[] = [], commits: number[] = [], active: boolean[] = [];
  let counter = 0;
  const session = createPaneResizeSession({ pointerId: 7, origin: 800, width: 440,
    frame: callback => { frames.set(++counter, callback); return counter; }, cancelFrame: id => { frames.delete(id); },
    listen: (type, handler) => { handlers.set(type, handler); return () => { handlers.delete(type); }; },
    preview: width => previews.push(width), commit: width => commits.push(width), active: value => active.push(value),
  });
  const send = (type: string, clientX: number, pointerId = 7) => handlers.get(type)?.({pointerId,clientX});
  const flush = () => { const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback()); };
  return {session,handlers,frames,previews,commits,active,send,flush};
}
const run = fixture();
for (let i=0; i<100; i++) run.send('pointermove', 800-i);
assert.equal(run.frames.size,1); assert.equal(run.previews.length,0); assert.equal(run.commits.length,0);
run.flush(); assert.deepEqual(run.previews,[539]); assert.equal(run.commits.length,0,'movement never commits the feed subtree');
run.send('pointermove',600); run.send('pointerup',550);
assert.deepEqual(run.commits,[690]); assert.equal(run.previews.at(-1),690,'pointer-up retains the last coordinate even before its scheduled frame');
assert.equal(run.frames.size,0); assert.equal(run.handlers.size,0); assert.deepEqual(run.active,[true,false]);
run.session.dispose(true);assert.equal(run.commits.length,1);
for (const type of ['pointercancel','blur']) {
  const f=fixture();f.send('pointermove',500);f.flush();f.send(type,500);
  assert.equal(f.previews.at(-1),440);assert.equal(f.commits.length,0);assert.equal(f.handlers.size,0);assert.deepEqual(f.active,[true,false]);
}
const exit=fixture();exit.send('pointermove',500);exit.session.dispose();exit.flush();
assert.equal(exit.previews.length,0);assert.equal(exit.handlers.size,0);assert.equal(exit.commits.length,0);
const other=fixture();other.send('pointermove',500,8);other.send('pointerup',500,8);other.send('pointermove',NaN);
assert.equal(other.frames.size,0);assert.equal(other.handlers.size,4);other.send('pointerup',-500);assert.deepEqual(other.commits,[900]);
const minimum=fixture();minimum.send('pointerup',1200);assert.deepEqual(minimum.commits,[300]);
console.log('Frame-coalesced transient resize, single commit, final position, cancellation, blur, disposal and pointer ownership passed.');
