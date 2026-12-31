import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {generatedImageUrl} from '../src/shared/generatedImageUrl';
const root=await mkdtemp(path.join(os.tmpdir(),'gods-eye-generated-image-test-'));
process.env.GODS_EYE_DATA_DIR=path.join(root,'data');process.env.GODS_EYE_ENV_DIR=path.join(root,'env');process.env.GODS_EYE_WORKSPACE_DB=path.join(root,'data/workspace.sqlite');process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'world-memory');
const {ResearchGeneratedImages,readNativeGeneratedImage,readNativeInlineImage,retireNativeGeneratedImage}=await import('../src/features/ask-ai/server/research/generatedImages');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
try{
 const workspace=path.join(root,'workspace');await mkdir(workspace);const file=path.join(workspace,'generated.png');await writeFile(file,png);
 const signal=new AbortController().signal;assert.deepEqual((await readNativeGeneratedImage(workspace,file,signal)).bytes,png);
 assert.deepEqual(readNativeInlineImage(png.toString('base64'),signal).bytes,png);
 assert.throws(()=>readNativeInlineImage('https://outside/image.png',signal),/Invalid/);
 assert.throws(()=>readNativeInlineImage(png.toString('base64'),AbortSignal.abort()),/aborted/i);
 const outside=path.join(root,'outside.png');await writeFile(outside,png);await assert.rejects(readNativeGeneratedImage(workspace,outside,signal),/outside/);
 const link=path.join(workspace,'linked.png');await symlink(file,link);await assert.rejects(readNativeGeneratedImage(workspace,link,signal),/outside/);
 await assert.rejects(readNativeGeneratedImage(workspace,file,AbortSignal.abort()),/aborted/i);
 assert.equal(await retireNativeGeneratedImage(workspace,file,Date.now()+1000),false,'pre-existing output preserved');
 assert.equal(await retireNativeGeneratedImage(workspace,file,0,[file]),false,'input attachment preserved');
 assert.equal(await retireNativeGeneratedImage(workspace,outside,0),false,'foreign file preserved');
 assert.equal(await retireNativeGeneratedImage(workspace,link,0),false,'symlink preserved');
 const disposable=path.join(workspace,'new-output.png');await writeFile(disposable,png);assert.equal(await retireNativeGeneratedImage(workspace,disposable,0),true);
 const store=new ResearchGeneratedImages(path.join(root,'images'));const artifact=await store.add(png,signal);assert.equal(generatedImageUrl(artifact.url),artifact.url);assert.deepEqual((await store.read(artifact.id,signal)).bytes,png);
 const encrypted=await readFile(path.join(root,'images',artifact.id+'.json'),'utf8');assert.ok(!encrypted.includes(png.toString('base64')),'durable image bytes are encrypted, not retained as plaintext');
 await assert.rejects(store.add(Buffer.from('<svg>not raster</svg>'),signal),/format/);await assert.rejects(store.read('../private',signal),/Invalid/);await assert.rejects(store.read(artifact.id,AbortSignal.abort()),/aborted/i);
 for(const url of ['file:///private/a.png','/api/connectors/research/generated-image/../../keys','https://localhost/private','/api/connectors/research/generated-image/123?url=https://example.com'])assert.equal(generatedImageUrl(url),null);
}finally{await rm(root,{recursive:true,force:true});}
console.log('Native image workspace ownership, raster bounds, encryption, abort and exact host references passed.');
