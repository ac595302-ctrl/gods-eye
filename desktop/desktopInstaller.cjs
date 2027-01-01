// The launcher can request an update. It cannot choose a URL, executable, key or destination.
const fs=require('node:fs');
const path=require('node:path');
const {verify,createHash}=require('node:crypto');
const {promisify}=require('node:util');
const {execFile,spawn}=require('node:child_process');
const run=promisify(execFile);
const publicKey=require('./updateKey.cjs');
const repo='ac595302-ctrl/gods-eye';
const suffix={mac:'mac-arm64.dmg',windows:'win-x64.exe',portable:'linux-x86_64.AppImage',debian:'linux-amd64.deb'};
function platformKind(platform=process.platform,arch=process.arch,image=process.env.APPIMAGE) {
  if(platform==='darwin' && arch==='arm64')return 'mac';
  if(platform==='win32' && arch==='x64')return 'windows';
  if(platform==='linux' && arch==='x64')return image?'portable':'debian';
  return null;
}
function readManifest(bytes,version) {
  if(!/^\d+\.\d+\.\d+(?:-preview\.\d+)?$/.test(version))throw Error('Invalid version');
  const files=new Map();
  for(const line of bytes.toString('utf8').trim().split(/\r?\n/)){
    const match=/^([a-f0-9]{64})  ([A-Za-z0-9_.-]+)$/.exec(line);
    if(!match || files.has(match[2]))throw Error('Invalid checksum file');
    files.set(match[2],match[1]);
  }
  if(files.size!==4 || !Object.values(suffix).every(s=>files.has('GodsEye-Preview-'+version+'-'+s)))
    throw Error('Wrong release');
  return files;
}
async function get(url,signal,request) {
  for(let n=0;n<4;n++){
    const response=await request(url,{redirect:'manual',signal,credentials:'omit'});
    if(response.status===200)return response;
    await response.body?.cancel();
    if(![301,302,303,307,308].includes(response.status))throw Error('Download unavailable');
    const next=new URL(response.headers.get('location'));
    if(next.protocol!=='https:' || next.username || next.password || next.port ||
      !['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(next.hostname))throw Error('Unexpected download host');
    url=next.href;
  }
  throw Error('Too many redirects');
}
async function small(url,signal,request) {
  const response=await get(url,signal,request);
  let size=0;const parts=[];
  for await (const chunk of response.body){
    size+=chunk.length;
    if(size>4096)throw Error('Oversized manifest');
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}
async function download({version,kind,dir,progress,signal,request=globalThis.fetch,key=publicKey}) {
  if(!Object.hasOwn(suffix,kind) || !/^\d+\.\d+\.\d+(?:-preview\.\d+)?$/.test(version))throw Error('Unsupported build');
  const base='https://github.com/'+repo+'/releases/download/v'+version+'/';
  const sums=base+'SHA256SUMS.txt';
  const [data,sig]=await Promise.all([small(sums,signal,request),small(sums+'.sig',signal,request)]);
  if(!verify(null,data,key,sig))throw Error('Invalid release signature');
  const name='GodsEye-Preview-'+version+'-'+suffix[kind];
  const expected=readManifest(data,version).get(name);
  const response=await get(base+name,signal,request);
  const size=Number(response.headers.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0||size>1500000000)throw Error('Invalid size');
  const disk=await fs.promises.statfs(dir);
  if(disk.bavail*disk.bsize < size+2000000000)throw Error('Low disk space');
  const file=path.join(dir,name),hash=createHash('sha256');
  const handle=await fs.promises.open(file,'wx',0o600);
  let count=0, last=-1;
  try{
    for await(const bytes of response.body){
      count+=bytes.length;
      if(count>size)throw Error('Oversized download');
      hash.update(bytes);
      await handle.writeFile(bytes);
      const percent=Math.floor(100*count/size);
      if(percent!==last){last=percent;progress(percent);}
    }
    if(count!==size||hash.digest('hex')!==expected)throw Error('Checksum mismatch');
    await handle.sync();
  } catch(error){await handle.close();await fs.promises.unlink(file);throw error;}
  await handle.close();
  return file;
}
// Stage beside the installed app so the final rename stays on its own volume.
async function stageMac(file,version,dir,exe) {
  const target=path.resolve(exe,'../../..');
  if(path.basename(target)!=="God's Eye Preview.app" || fs.realpathSync(target)!==target ||
    target.startsWith('/Volumes/') || target.includes('/AppTranslocation/'))throw Error('Manual install required');
  const mount=path.join(dir,'mount');
  await fs.promises.mkdir(mount);
  const bundle=path.join(mount,path.basename(target));
  const scratch=await fs.promises.mkdtemp(path.join(path.dirname(target),'.godseye-update-'));
  const next=path.join(scratch,path.basename(target));
  try{
    await run('/usr/bin/hdiutil',['attach','-readonly','-nobrowse','-noautoopen','-mountpoint',mount,file],{timeout:120000});
    try {
      if(!fs.lstatSync(bundle).isDirectory())throw Error('Missing application');
      await run('/usr/bin/ditto',[bundle,next],{timeout:180000});
      const info=path.join(next,'Contents/Info.plist');
      for(const [field,value] of [['CFBundleIdentifier','app.godseye.preview'],['CFBundleShortVersionString',version]]){
        const {stdout}=await run('/usr/bin/plutil',['-extract',field,'raw','-o','-',info]);
        if(stdout.trim()!==value)throw Error('Incorrect bundle');
      }
      await run('/usr/bin/codesign',['--verify','--deep','--strict',next],{timeout:120000});
    } finally {await run('/usr/bin/hdiutil',['detach',mount],{timeout:60000});}
    return {target,next,scratch};
  }catch(e){await fs.promises.rm(scratch,{recursive:true,force:true});throw e;}
}
function replace({target,next,scratch},relaunch) {
  const old=path.join(scratch,'previous');
  fs.renameSync(target,old);
  try {
    fs.renameSync(next,target);
    relaunch(target);
  } catch(error) {
    if(fs.existsSync(target))fs.renameSync(target,next);
    fs.renameSync(old,target);
    throw error;
  }
  // Only after successful scheduling. Missing cleanup cannot damage the new app.
  try{fs.rmSync(scratch,{recursive:true,force:true});}catch{}
}
async function install({app,shell,file,version,kind,dir,ready}) {
  let commit;
  if(kind==='mac'){
    const stage=await stageMac(file,version,dir,process.execPath);
    commit=()=>replace(stage,()=>app.relaunch());
  } else if(kind==='portable'){
    const target=process.env.APPIMAGE;
    if(!target || !path.isAbsolute(target) || !fs.lstatSync(target).isFile() || !target.endsWith('.AppImage'))throw Error('Manual install required');
    const scratch=await fs.promises.mkdtemp(path.join(path.dirname(target),'.godseye-update-'));
    const next=path.join(scratch,'next.AppImage');
    try {
      await fs.promises.copyFile(file,next,fs.constants.COPYFILE_EXCL);
      await fs.promises.chmod(next,0o755);
    }catch(e){await fs.promises.rm(scratch,{recursive:true,force:true});throw e;}
    commit=()=>replace({target,next,scratch},exe=>app.relaunch({execPath:exe,args:[]}));
  } else if(kind==='windows'){
    commit=()=>{
      const child=spawn(file,['/S','--updated','--force-run'],{detached:true,stdio:'ignore'});
      child.once('error',()=>void shell.showItemInFolder(file));
      child.unref();
    };
  } else if(kind==='debian'){
    // The system package manager owns privileges and any confirmation.
    if(await shell.openPath(file))throw Error('Open the release page');
    ready('installer');
    return;
  } else throw Error('Unsupported platform');
  app.once('will-quit',()=>{
    try {commit();} catch {shell.showItemInFolder(file);}
  });
  ready('restart');
  app.quit(); // Existing unsaved work and running-build guards still apply.
}
module.exports={platformKind,readManifest,download,replace,install,repo};
