import assert from 'node:assert/strict';
import {groupAutomaticRecords} from '../src/features/unified-files/ui/groupAutomaticRecords';

const rows=(ids:string)=>ids.split('').map(id=>({id,auto:id===id.toUpperCase()}));
const shape=(ids:string)=>groupAutomaticRecords(rows(ids),row=>row.auto).map(item=>item.kind==='group'?`[${item.records.map(row=>row.id).join('')}]`:item.record.id).join('');
assert.equal(shape('aABCb'),'a[ABC]b','a run becomes one row, in place');
assert.equal(shape('aAb'),'aAb','one on its own stays a normal row');
assert.equal(shape('ABaCD'),'[AB]a[CD]','separate runs stay separate');
assert.equal(shape('abc'),'abc');
assert.equal(shape('AB'),'[AB]');
assert.deepEqual(groupAutomaticRecords([],()=>true),[]);
const all=groupAutomaticRecords(rows('aABCb'),row=>row.auto).flatMap(item=>item.kind==='group'?item.records:[item.record]).map(row=>row.id).join('');
assert.equal(all,'aABCb','no record is lost');
console.log('Automatic saves group without losing a record.');
