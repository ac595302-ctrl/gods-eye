import assert from 'node:assert/strict';
import {confirmWindowClose,guardFeatureHostTransition,guardWindowClose,hasWindowCloseGuard,prepareFeatureHostTransition} from '../src/platform/windowLeaveGuard';
let saved=0,running=false;
const leave=guardFeatureHostTransition('neural-map',()=>{if(running)return false;saved++;return true;});
assert.equal(prepareFeatureHostTransition('neural-map'),true);assert.equal(saved,1,'draft captured synchronously before a replacement host reads it');
running=true;assert.equal(prepareFeatureHostTransition('neural-map'),false,'a running build cannot be silently lost by window close');
assert.equal(prepareFeatureHostTransition('files'),true,'unrelated windows are unaffected');leave();assert.equal(prepareFeatureHostTransition('neural-map'),true,'retired hosts leave no guard behind');assert.equal(saved,1);console.log('windowLeaveGuard ok');
// Unsaved input asks only on close: opening or moving a window is a host transition and stays unasked.
let answer=false,asked=0;
const drop=guardWindowClose('settings-1',()=>{asked++;return answer;});
assert.equal(prepareFeatureHostTransition('settings'),true);assert.equal(asked,0);
assert.equal(confirmWindowClose('settings-1'),false,'a refused question keeps the window');answer=true;assert.equal(confirmWindowClose('settings-1'),true);
drop();assert.equal(hasWindowCloseGuard('settings-1'),false);assert.equal(confirmWindowClose('settings-1'),true);assert.equal(asked,2);
