import assert from 'node:assert/strict';
import fs from 'node:fs';

// F-088 (source contract; writeAppMemoryItem behaviour is covered by
// appMemoryLargeOriginal): Blackboard captures reached canonical Memory through
// the UI compactor (1,600-character strings, 16 array items, 24 keys, depth 3).
// Memory now receives the complete entry; the compactor bounds only the
// browser-persisted list.
const source=fs.readFileSync('src/store/useBlackboardStore.ts','utf8');
const write=source.slice(source.indexOf("writeAppMemoryItem('blackboard'"),source.indexOf("App capture retention pending"));
assert.ok(write.length>0,'Blackboard captures use the shared large-content-aware adapter write');
assert.match(write,/\.\.\.newEntry\}/,'the complete entry is retained');
assert.doesNotMatch(write,/compactBlackboardEntry/,'the UI compactor never shapes retained Memory');
assert.match(source,/persist[\s\S]*compactBlackboardEntry/,'the compactor still bounds the persisted UI list');
console.log('Blackboard Memory captures are complete; compaction stays a UI-list bound.');
