import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

// Official release SHASUMS256.txt, pinned 29 October 2026. This host is only for
// the ONNX subprocess: Electron's V8 memory cage cannot own native ORT buffers.
export const NODE_VERSION='24.22.1';
const hashes={
 'darwin-arm64':'89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7',
 'darwin-x64':'d132557e7ee2b85af08b0c8c34338e65c6430f2238d01f727728ef42dc83b035',
 'linux-arm64':'33c37be234ba8bee041961047b19160f4d7d0f164e8e246f78bdd10feff148b3',
 'linux-x64':'eb6728e77c576a35162c122c45ccadf224d89ff00abc8dae46cc2897c6002d7c',
 'win-arm64':'a0c807319fede24c4a0d8f84564c82a619bd313b16b10c007c383c2609e99171',
 'win-x64':'d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5',
};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function prepareEmbeddingNode(destination){
 const platform=process.platform==='win32'?'win':process.platform,key=platform+'-'+process.arch,expected=hashes[key];
 if(!expected)throw Error('No pinned embedding Node runtime for '+key);
 const name='node-v'+NODE_VERSION+'-'+key,filename=name+(platform==='win'?'.zip':'.tar.gz');
 const cache=path.join(os.homedir(),'.cache','gods-eye-build','node-'+NODE_VERSION),archive=path.join(cache,filename);
 await fs.mkdir(cache,{recursive:true});
 let bytes=await fs.readFile(archive).catch(()=>null);
 if(!bytes||digest(bytes)!==expected){
  const response=await fetch('https://nodejs.org/dist/v'+NODE_VERSION+'/'+filename,{signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error('Official Node runtime download failed: '+response.status);
  const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>80*1024*1024)throw Error('Node runtime archive exceeds build bound.');chunks.push(chunk);}
  bytes=Buffer.concat(chunks);if(digest(bytes)!==expected)throw Error('Node runtime checksum mismatch; refusing to package it.');
  await fs.writeFile(archive,bytes,{mode:0o600});
 }
 const unpack=await fs.mkdtemp(path.join(cache,'unpack-'));
 try{
  // Both formats are handled by the system tar on supported build hosts.
  // Only the program and its licence are unpacked: the rest of the archive is another 90 MB that nothing here uses.
  const executable=platform==='win'?'node.exe':'node',inside=platform==='win'?executable:'bin/'+executable,binary=path.join(unpack,name,inside);
  execFileSync('tar',['-xf',archive,'-C',unpack,name+'/'+inside,name+'/LICENSE']);
  await fs.mkdir(destination,{recursive:true});await fs.copyFile(binary,path.join(destination,executable),constants.COPYFILE_FICLONE);
  if(platform!=='win')await fs.chmod(path.join(destination,executable),0o755);
  await fs.copyFile(path.join(unpack,name,'LICENSE'),path.join(destination,'LICENSE'));
  await fs.writeFile(path.join(destination,'manifest.json'),JSON.stringify({version:NODE_VERSION,platform:key,archive:filename,archiveSha256:expected,binarySha256:digest(await fs.readFile(binary)),origin:'https://nodejs.org/dist/v'+NODE_VERSION+'/'},null,2)+'\n');
 }finally{await fs.rm(unpack,{recursive:true,force:true});}
}
