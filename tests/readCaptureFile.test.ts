import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {readCaptureFile} from '../src/components/nodeEngine/splat/readCaptureFile';
async function main(){
 const signal=new AbortController().signal;
 assert.equal((await readCaptureFile(new File([new Uint8Array(96)],'Room.splat'),signal)).count,3);
 const data=Buffer.alloc(43);data.writeUInt32LE(0x5053474e,0);data.writeUInt32LE(2,4);data.writeUInt32LE(3,8);data[13]=12;
 assert.equal((await readCaptureFile(new File([gzipSync(data)],'Room.spz'),signal)).count,3);
 await assert.rejects(readCaptureFile(new File([new Uint8Array(33)],'Broken.splat'),signal),/whole number/);
 await assert.rejects(readCaptureFile(new File(['ply\nformat ascii 1.0\n'],'Wrong.ply'),signal),/header|binary/);
 await assert.rejects(readCaptureFile({name:'Large.splat',size:3*1024**3} as File,signal),/2 GiB/);
 const aborted=new AbortController();aborted.abort();await assert.rejects(readCaptureFile(new File([new Uint8Array(96)],'Room.splat'),aborted.signal));
 console.log('Bounded capture intake: binary count, gzip SPZ, malformed/oversize rejection and cancellation pass.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
