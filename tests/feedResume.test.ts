import assert from 'node:assert/strict';import {FEED_RESUME_PENDING_TTL_MS, subscribeFeedResume} from '../src/utils/feedResume';
const listeners=new Map<string,()=>void>();let visible=true,online=true,time=0,calls=0;
const stop=subscribeFeedResume(()=>{ calls++; },{visible:()=>visible,online:()=>online,now:()=>time,listen:(event,fn)=>{listeners.set(event,fn);return()=>listeners.delete(event);}});
visible=false;listeners.get('visibilitychange')!();assert.equal(calls,0);
visible=true;listeners.get('visibilitychange')!();listeners.get('focus')!();assert.equal(calls,1,'wake/focus burst checks freshness once');
time=2000;online=false;listeners.get('focus')!();assert.equal(calls,1);
online=true;listeners.get('online')!();assert.equal(calls,2);
time=800000;listeners.get('wheel')!();listeners.get('pointerdown')!();assert.equal(calls,3,'Resuming interaction after foreground idle checks freshness without a topic sweep');
stop();assert.equal(listeners.size,0);

const asyncListeners = new Map<string, () => void>();
let asyncTime = 0;
let asyncCalls = 0;
let complete!: () => void;
let fail!: (error: Error) => void;
const stopAsync = subscribeFeedResume(() => {
  asyncCalls++;
  return new Promise<void>((resolve, reject) => { complete = resolve; fail = reject; });
}, {
  visible: () => visible, online: () => online, now: () => asyncTime,
  listen: (event, callback) => { asyncListeners.set(event, callback); return () => { asyncListeners.delete(event); }; },
});
asyncListeners.get('wheel')!();
for (let index = 0; index < 12; index++) {
  asyncTime += 1_500;
  asyncListeners.get(index % 2 ? 'wheel' : 'focus')!();
}
assert.equal(asyncCalls, 1, 'continued interaction cannot supersede a pending refresh');
complete();
await new Promise<void>(resolve => setImmediate(resolve));
asyncListeners.get('pointerdown')!();
assert.equal(asyncCalls, 2, 'a completed refresh releases the owner');
fail(new Error('Synthetic offline refresh'));
await new Promise<void>(resolve => setImmediate(resolve));
asyncTime += 1_500;
asyncListeners.get('online')!();
assert.equal(asyncCalls, 3, 'rejected refreshes do not pin recovery forever');
const staleListener = asyncListeners.get('wheel')!;
stopAsync();
complete();
await new Promise<void>(resolve => setImmediate(resolve));
asyncTime += 1_500;
staleListener();
assert.equal(asyncCalls, 3, 'a pending check cannot reactivate a disposed surface');
assert.equal(asyncListeners.size, 0);

const wakeListeners = new Map<string, () => void>();
let wakeTime = 0;
const wakeCompletions: (() => void)[] = [];
const stopWake = subscribeFeedResume(() => new Promise<void>(resolve => { wakeCompletions.push(resolve); }), {
  visible: () => true, online: () => true, now: () => wakeTime,
  listen: (event, callback) => { wakeListeners.set(event, callback); return () => { wakeListeners.delete(event); }; },
});
wakeListeners.get('focus')!();
wakeTime = FEED_RESUME_PENDING_TTL_MS - 1;
wakeListeners.get('wheel')!();
assert.equal(wakeCompletions.length, 1, 'healthy operations keep exclusive ownership until their deadline');
wakeTime = FEED_RESUME_PENDING_TTL_MS;
wakeListeners.get('focus')!();
assert.equal(wakeCompletions.length, 2, 'an overdue operation does not pin recovery while its timer is suspended');
wakeCompletions[0]();
await new Promise<void>(resolve => setImmediate(resolve));
wakeTime += 1_500;
wakeListeners.get('wheel')!();
assert.equal(wakeCompletions.length, 2, 'an old completion cannot unlock the successor operation');
wakeCompletions[1]();
await new Promise<void>(resolve => setImmediate(resolve));
wakeTime += 1_500;
wakeListeners.get('online')!();
assert.equal(wakeCompletions.length, 3);
stopWake();
wakeCompletions[2]();
await new Promise<void>(resolve => setImmediate(resolve));
assert.equal(wakeListeners.size, 0);
console.log('Feed resume foreground gating, wake deduplication, async single-flight/retry and teardown passed.');
