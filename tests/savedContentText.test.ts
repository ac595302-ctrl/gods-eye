import assert from 'node:assert/strict';
import {savedContentText} from '../src/features/unified-memory/ui/entities/savedContentText';
const exact='  First line.\nSecond line, with <b>literal text</b>.  ';
for(const content of [exact,{data:exact},{data:{text:exact}},{text:exact}])assert.equal(savedContentText(JSON.stringify({content})),exact);
assert.equal(savedContentText(exact),exact);
assert.equal(savedContentText(JSON.stringify({content:{data:{text:exact},other:'Preserved in source structure'}})),exact);
assert.equal(savedContentText('{"content":{"data":{"text":"partial'),null,'partial JSON is not guessed');
assert.equal(savedContentText('{"provider":{"text":"not a saved-file field"}}'),null);
assert.equal(savedContentText('[{"text":"provider rows"}]'),null);
assert.equal(savedContentText('{"content":{"data":{"text":0}}}'),null);

// Notes, memos and receipts show what the person wrote, not their storage envelope.
{
 const envelope=(content:unknown)=>JSON.stringify({feature:'notepad-notes',id:'x',type:'notepad-note',content});
 assert.equal(savedContentText(envelope({title:'Harbor',kind:'note',body:'Crane seven was idle.',tags:[]})),'Crane seven was idle.');
 assert.equal(savedContentText(envelope({transcript:'Spoken words.'})),'Spoken words.');
 assert.equal(savedContentText(envelope({title:'Strategy',summary:'Measured +1.00%.',rules:{}})),'Measured +1.00%.');
 assert.equal(savedContentText(envelope({title:'Empty',body:'   '})),null,'a blank body shows the receipt, not a blank record');
 assert.equal(savedContentText(envelope({title:'Provider row',price:1})),null,'unknown fields are never guessed');
}
// A page cut from the middle of a JSON original stays behind the source disclosure.
assert.equal(savedContentText('"canonicalRevisionId": null,\n "title": "Either Chris"'),null);
assert.equal(savedContentText('},\n  "link": "https://example.test"'),null);
assert.equal(savedContentText('He said: "wait" and left.'),'He said: "wait" and left.','ordinary quotes stay readable');
assert.equal(savedContentText('anger\",\"shape\":\"path\",\"size\":[1,1,1]',true),null,'a structured saved envelope never renders a mid-word JSON fragment as prose');
assert.equal(savedContentText(exact,true),null,'raw structural spans stay available in the disclosure');
assert.equal(savedContentText(JSON.stringify({content:{summary:exact}}),true),exact,'complete supported structured text still reads normally');
console.log('Saved source text: exact supported fields, whitespace, literal markup and explicit unknown/partial structures passed.');
