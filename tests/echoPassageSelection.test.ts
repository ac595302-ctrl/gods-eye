import assert from 'node:assert/strict';
import {savedPassageSelection} from '../src/features/echo-memos/ui/echoSelections';
const passages=['one','two','three'].map(id=>({id,text:id,start:0,end:0}));
assert.deepEqual(savedPassageSelection(passages,['two','old','two']),['two']);
assert.deepEqual(savedPassageSelection(passages,[]),[]);
assert.deepEqual(savedPassageSelection(passages,'two'),[]);
assert.deepEqual(savedPassageSelection(passages,null),[]);
assert.deepEqual(savedPassageSelection(passages,undefined),['one','two','three']);
