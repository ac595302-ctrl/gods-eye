import assert from 'node:assert/strict';
import { requestGmailSourceHandoff, consumeGmailSourceHandoff } from '../src/features/external-apps/runtime/gmailSourceHandoff';
const prior=Object.getOwnPropertyDescriptor(globalThis,'window'),now=Date.now;
Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
try {
  requestGmailSourceHandoff('new-window','private-message','account-a');
  assert.equal(consumeGmailSourceHandoff('older-hidden-window'),undefined,'an already mounted account surface cannot steal another window’s source');
  assert.equal(consumeGmailSourceHandoff(),undefined,'route host does not consume a window-specific handoff');
  assert.deepEqual(consumeGmailSourceHandoff('new-window'),{id:'private-message',mailboxKey:'account-a'});
  assert.equal(consumeGmailSourceHandoff('new-window'),undefined,'one shot');
  const draft = {selection:{messageId:'private-message',threadId:'thread-1',mailboxKey:'a'.repeat(64),revision:'b'.repeat(64)},question:'When is it due?'};
  requestGmailSourceHandoff('draft','private-message',draft.selection.mailboxKey,draft);
  assert.equal(consumeGmailSourceHandoff('other'),undefined);
  assert.deepEqual(consumeGmailSourceHandoff('draft')?.draft,draft,'carry the exact review and question to the selected target');
  assert.equal(consumeGmailSourceHandoff('draft'),undefined);
  requestGmailSourceHandoff('target','expires',draft.selection.mailboxKey,draft);Date.now=()=>now()+31000;
  assert.equal(consumeGmailSourceHandoff('target'),undefined,'no stale provider identifier survives the handoff deadline');
} finally {Date.now=now;if(prior)Object.defineProperty(globalThis,'window',prior);else Reflect.deleteProperty(globalThis,'window');}
console.log('Private source handoffs bind one target window, cannot be stolen by a route/hidden window, expire and never persist IDs.');
