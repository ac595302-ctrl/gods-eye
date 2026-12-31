import assert from 'node:assert/strict';
import {createDecipheriv,createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import {exportMemoryArchive,restoreMemoryArchive} from '../src/platform/memory/server/memoryArchive';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-original-recovery-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const [{IntelRuntimeStore},{OriginalStore},{getWorkspaceDb,workspaceRecoveryContext,encryptLocalSecret}]=await Promise.all([
 import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/workspace/server/originalStore'),import('../src/platform/workspace/server/workspaceStore')
]);
const store=new IntelRuntimeStore(),originals=new OriginalStore(),workspace=getWorkspaceDb();
try{
 assert.equal(store.path,workspaceRecoveryContext().databasePath,'exercise the actual shared physical database');
 const bytes=Buffer.from('RIFF\x12\x00\x00\x00WAVEfmt synthetic original audio');
 const saved=originals.retain(bytes,'Synthetic retained audio.wav','audio/wav').original;
 // A legacy text-sealed original must remain recoverable as well.
 const legacyBytes=Buffer.from('legacy original bytes'),legacyId='legacy-original-fixture';
 workspace.prepare('INSERT INTO workspace_originals VALUES(?,?,?,?,?)').run(legacyId,createHash('sha256').update(legacyBytes).digest('hex'),legacyBytes.length,JSON.stringify({id:legacyId}),JSON.stringify(encryptLocalSecret(legacyBytes.toString('base64'),legacyId+':original')));
 const secret='fixture credential must be scrubbed from SQLite free pages';
 workspace.prepare("INSERT INTO workspace_api_tokens(id,name,prefix,token_hash,created_at) VALUES('fixture-token','Fixture',?,?,'2026-10-23')").run(secret,secret);
 const context=workspaceRecoveryContext(),memoryKey=store.worldMemoryRecallReaderContext().key!.toString('base64'),passphrase='Synthetic original recovery passphrase';
 for(const [name,key]of [['missing',null],['wrong','wrong fixture key']]as const){
  const directory=path.join(root,name);await mkdir(directory);
  await assert.rejects(exportMemoryArchive({databasePath:store.path,directory,passphrase,memoryKey,workspaceKey:key}));
 }
 const directory=path.join(root,'export');await mkdir(directory);
 const receipt=await exportMemoryArchive({databasePath:store.path,directory,passphrase,memoryKey,workspaceKey:context.keyMaterial});
 assert.equal(receipt.originals,2);assert.equal(receipt.includesWorkspaceKey,true);
 assert.equal(JSON.stringify(receipt).includes(context.keyMaterial),false,'receipts never contain a key');
 const archive=path.join(directory,'memory.gememory');assert.equal((await readFile(archive)).includes(Buffer.from(context.keyMaterial)),false);
 const recovered=await restoreMemoryArchive({archive,directory:path.join(root,'restored'),passphrase});
 assert.equal(recovered.originals,2);
 const recoveredKey=await readFile(path.join(root,'restored','workspace-vault.key'),'utf8');
 assert.equal(recoveredKey,context.keyMaterial);assert.equal((await stat(path.join(root,'restored','workspace-vault.key'))).mode&0o777,0o600);
 const db=new Database(recovered.databasePath,{readonly:true});
 try{
  const row=db.prepare('SELECT ciphertext,iv,tag FROM workspace_original_bytes WHERE id=?').get(saved.id)as{ciphertext:Buffer;iv:Buffer;tag:Buffer};
  const decipher=createDecipheriv('aes-256-gcm',createHash('sha256').update(recoveredKey).digest(),row.iv);
  decipher.setAAD(Buffer.from(saved.id+':original'));decipher.setAuthTag(row.tag);
  assert.deepEqual(Buffer.concat([decipher.update(row.ciphertext),decipher.final()]),bytes,'independent restored-original decryption');
  assert.deepEqual(db.prepare('SELECT * FROM workspace_originals ORDER BY id').all(),workspace.prepare('SELECT * FROM workspace_originals ORDER BY id').all());
  for(const table of receipt.omittedTables)assert.equal((db.prepare('SELECT count(*) n FROM '+table).get()as{n:number}).n,0,table+' omitted');
 }finally{db.close();}
 assert.equal((await readFile(recovered.databasePath)).includes(Buffer.from(secret)),false,'secure delete scrubs credential bytes from the exported copy');
 assert.equal((workspace.prepare('SELECT count(*) n FROM workspace_api_tokens').get()as{n:number}).n,1,'live credentials unchanged');
 assert.deepEqual(originals.content(saved.id).bytes,bytes,'live original unchanged');
 console.log('Shared Memory/workspace recovery: binary and legacy originals, independently decrypted bytes, both keys, credential omission/free-page scrubbing, missing/wrong-key refusal and untouched live data passed.');
}finally{store.close();workspace.close();await rm(root,{recursive:true,force:true});}
