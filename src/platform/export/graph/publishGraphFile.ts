import fs from 'node:fs';
import path from 'node:path';
import {graphExtensions,type NativeGraphFormat} from '../../../shared/desktopGraphExport';
import {GRAPH_EXPORT_LIMITS} from './graphExportPacket';

export type NativeDestination={location:string;dev:string;ino:string};

// The desktop chooser alone supplies a destination. Publication is atomic
// and create-only. A name collision or unsupported filesystem fails closed.
export async function publishGraphFile(dest:NativeDestination,format:NativeGraphFormat,bytes:Uint8Array,
  recheck:()=>void,signal?:AbortSignal,ready?:()=>Promise<void>){
  const file=dest.location,folder=path.dirname(file);
  const fail=()=>{throw Error('Choose a new local graph file.');};
  if(!path.isAbsolute(file)||path.resolve(file)!==file||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(file)||
    path.basename(file).includes(':')||path.extname(file).toLowerCase()!=='.'+graphExtensions[format]||
    !bytes.byteLength||bytes.byteLength>GRAPH_EXPORT_LIMITS.fileBytes)fail();
  const checkFolder=()=>{
    const stat=fs.statSync(folder,{bigint:true});
    if(!stat.isDirectory()||String(stat.dev)!==dest.dev||String(stat.ino)!==dest.ino||
      fs.realpathSync.native(folder)!==folder||fs.lstatSync(file,{throwIfNoEntry:false}))fail();
  };
  signal?.throwIfAborted();
  checkFolder();
  const staging=await fs.promises.mkdtemp(path.join(folder,'.graph-'));
  const temp=path.join(staging,'file');
  try{
    signal?.throwIfAborted();
    await fs.promises.writeFile(temp,bytes,{flag:'wx',mode:0o600,signal});
    signal?.throwIfAborted();
    await ready?.();
    signal?.throwIfAborted();
    checkFolder();
    // Slow filesystem metadata reads must finish before the last live proof.
    recheck();
    signal?.throwIfAborted();
    fs.linkSync(temp,file);
    return true;
  }finally{
    // No recursive removal and no rename-over-existing fallback.
    try{fs.unlinkSync(temp);}catch{}
    try{fs.rmdirSync(staging);}catch{}
  }
}
