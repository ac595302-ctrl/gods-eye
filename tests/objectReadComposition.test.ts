import assert from 'node:assert/strict';
import { beforeMemoryPaging } from './reviewedMemoryPage';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
import {requireGitHistory} from './gitHistory';
requireGitHistory('objectReadComposition', ["cad053a"]);
const ledger=JSON.parse(fs.readFileSync('tests/ledgers/world-memory-object-reads-extraction.json','utf8'));
assert.equal(ledger.originCommit,'cad053a');
const before=execFileSync('git',['show','cad053a:'+ledger.source],{encoding:'utf8',maxBuffer:8*1024*1024});
const original=ts.createSourceFile(ledger.source,before,ts.ScriptTarget.Latest,true),store=original.statements.find(node=>ts.isClassDeclaration(node)&&node.name?.text==='IntelRuntimeStore') as ts.ClassDeclaration;
const liveSource=beforeMemoryPaging(ledger.module, fs.readFileSync(ledger.module,'utf8'));
// Only replace the shared receipt-count expression. Its runtime behavior is
// tested for News promotions, repeated decisions and deleted sources.
const countExpression="${liveObjectSourceCountSql('o')}";
assert.equal(liveSource.split(countExpression).length,4);
const source=liveSource.replaceAll(countExpression,'(SELECT COUNT(*) FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id = os.source_id WHERE os.object_id = o.id AND s.deleted_at IS NULL)'),module=ts.createSourceFile(ledger.module,source,ts.ScriptTarget.Latest,true);
const methods={get:['getWorldMemoryObject','readWorldMemoryObject'],batch:['listWorldMemoryObjectsByIds','readWorldMemoryObjectsByIds'],redirect:['findWorldMemoryObjectRedirect','readWorldMemoryObjectRedirect'],resolve:['resolveWorldMemoryObjectIdentity','resolveReadWorldMemoryObjectIdentity']};
for(const [key,[name,owner]] of Object.entries(methods)){
  const old=store.members.find(node=>node.name?.getText(original)===name) as ts.MethodDeclaration;
  assert.equal(ledger.methods[key],'  '+before.slice(old.getStart(original),old.end),'The ledger matches the reviewed immutable checkpoint');
  const body=before.slice(old.body!.getStart(original)+1,old.body!.end-1);assert.equal(ledger.bodies[key],body);
  const current=module.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===owner) as ts.FunctionDeclaration;
  const restored=source.slice(current.body!.getStart(module)+1,current.body!.end-1).replaceAll('reader.db','this.db').replaceAll('reader.objectFromRow','this.worldObjectFromRow').replaceAll('readWorldMemoryObjectRedirect(reader,','this.findWorldMemoryObjectRedirect(').replaceAll('resolveReadWorldMemoryObjectIdentity(reader,','this.resolveWorldMemoryObjectIdentity(');
  assert.equal(restored,body,'Every original query/resolution body byte is recovered');
}
assert.doesNotMatch(source,/\bthis\.|\b(?:INSERT INTO|UPDATE intel_|DELETE FROM)\b/);
const currentStore=fs.readFileSync(ledger.source,'utf8');
for(const name of ['readWorldMemoryObject','readWorldMemoryObjectsByIds','readWorldMemoryObjectRedirect','resolveReadWorldMemoryObjectIdentity'])assert.ok(currentStore.includes('return '+name+'('));
assert.match(currentStore,/private insertWorldMemoryObjectRedirect/,'Merge/write redirect ownership remains in the store');
console.log('Object detail/batch/redirect/resolution read ownership recovers every original body byte from cad053a; writes and lifetime remain store-owned.');
