import { checkMapReplay, checkOriginalReplay } from './originalMapParent';
import {createHash,randomUUID} from 'node:crypto';
import {rmSync} from 'node:fs';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {getWorkspaceDb,encryptLocalBytes,decryptLocalBytes,decryptLocalSecret} from './workspaceStore';
import {pictureType} from '../shared/pictureType';
import {ORIGINAL_MAX_BYTES,ORIGINAL_LIBRARY_MAX_BYTES,originalRole,type OriginalRole,type RetainedOriginal} from '../shared/originals';
const failure=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
export class OriginalStore {
 private db=getWorkspaceDb();
 constructor(){this.db.exec('CREATE TABLE IF NOT EXISTS workspace_originals(id TEXT PRIMARY KEY,sha256 TEXT NOT NULL UNIQUE,bytes INTEGER NOT NULL,metadata TEXT NOT NULL,sealed TEXT NOT NULL);CREATE TABLE IF NOT EXISTS workspace_original_bytes(id TEXT PRIMARY KEY REFERENCES workspace_originals(id) ON DELETE CASCADE,ciphertext BLOB NOT NULL,iv BLOB NOT NULL,tag BLOB NOT NULL)');}
 list(){return (this.db.prepare('SELECT metadata FROM workspace_originals ORDER BY rowid DESC LIMIT 500').all() as {metadata:string}[]).map(row=>JSON.parse(row.metadata) as RetainedOriginal)
   .filter(file=>file.role!=='map-picture' && !file.mapParent && (file.role!=='record-body'||!!file.trashedAt));}
 get(id:string){const row=this.db.prepare('SELECT metadata FROM workspace_originals WHERE id=?').get(id) as {metadata:string}|undefined;if(!row)throw failure('Original is unavailable.',404);return JSON.parse(row.metadata) as RetainedOriginal;}
 retain(bytes:Buffer,name:string,mimeType:string,role?:OriginalRole,mapParent?:RetainedOriginal['mapParent'],buildingView?:RetainedOriginal['buildingView']){
  if(!bytes.length||bytes.length>ORIGINAL_MAX_BYTES)throw failure('Choose a nonempty original up to 32 MiB.',413);
  if(!name.trim()||name.length>240||mimeType.length>120)throw failure('Invalid original metadata.');
  if(mapParent && (role || mediaType(bytes,mimeType)!=='image/png' || pictureType(bytes)!=='image/png'))throw failure('A bound map picture must be a PNG.');
  const sha256=createHash('sha256').update(bytes).digest('hex');
  return this.db.transaction(()=>{
   const existing=this.db.prepare('SELECT id FROM workspace_originals WHERE sha256=?').get(sha256) as {id:string}|undefined;
   if(existing){const original=this.get(existing.id);checkOriginalReplay(original,role,mapParent,buildingView);
    // A previously misclassified upload may already be referenced. Only
    // repair the MIME on exact replay, after all prior-owner checks.
    if(original.id!==existing.id||original.sha256!==sha256||original.bytes!==bytes.length)throw failure('Original integrity check failed.',500);
    const corrected=pictureMetadata(original,bytes);
    if(corrected!==original)this.db.prepare('UPDATE workspace_originals SET metadata=? WHERE id=?').run(JSON.stringify(corrected),existing.id);
    return {original:corrected,replayed:true};}
   const usage=this.db.prepare('SELECT COALESCE(SUM(bytes),0) AS bytes,COUNT(*) AS count FROM workspace_originals').get() as {bytes:number;count:number};
   if(usage.bytes+bytes.length>ORIGINAL_LIBRARY_MAX_BYTES||usage.count>=500)throw failure('Originals storage is full. Download and manage retained originals in Unified Files; no existing bytes were removed.',413);
   const original:RetainedOriginal={id:randomUUID(),name:name.replace(/[\x00-\x1f\x7f]/g,'_'),mimeType:mediaType(bytes,mimeType),sha256,bytes:bytes.length,createdAt:new Date().toISOString(),...(buildingView?{buildingView}:{}),...(mapParent?{role:'map-picture' as const,mapParent}:originalRole(role)?{role:originalRole(role)}:{})};
   const sealed=encryptLocalBytes(bytes,original.id+':original');
   this.db.prepare('INSERT INTO workspace_originals VALUES(?,?,?,?,?)').run(original.id,sha256,bytes.length,JSON.stringify(original),'binary/v1');
   this.db.prepare('INSERT INTO workspace_original_bytes VALUES(?,?,?,?)').run(original.id,sealed.ciphertext,sealed.iv,sealed.tag);
   return {original,replayed:false};
  })();
 }
 // Generic readers (Lens, embeddings, file lists) have no source-bound grant.
 // Only the operator route supplies an exact, freshly confirmed parent.
 content(id:string,mapParent?:RetainedOriginal['mapParent']){
  const original=this.get(id);
  if(original.buildingView)throw failure('Open this view-only footprint file in Files.',403);
  checkMapReplay(original,mapParent);
  const {bytes}=this.readBytes(original);
  return {original:pictureMetadata(original,bytes),bytes};
 }
 // Only geometry and declared labels leave this bounded worker read. The
 // operator route verifies the exact owner and policy before and after.
 async buildingPlan(id:string,sha256:string,host:'files'|'world-map'){
  const {readBuildingFootprints}=await import('../../../shared/buildingFootprints');
  const original=this.get(id);
  if(original.trashedAt||original.role||original.mapParent||original.sha256!==sha256||
    (original.buildingView!==undefined && original.buildingView!=='world-map' && original.buildingView!==host))
    throw failure('Reopen the current footprint file in Files.',403);
  return readBuildingFootprints(this.readBytes(original).bytes);
 }
 private readBytes(original:RetainedOriginal){
  const id=original.id;
  const row=this.db.prepare('SELECT sealed FROM workspace_originals WHERE id=?').get(id) as {sealed:string};if(row.sealed==='file/v1')throw failure('This large original streams through the content route.',409);const bytes=row.sealed==='binary/v1'?decryptLocalBytes(this.db.prepare('SELECT ciphertext,iv,tag FROM workspace_original_bytes WHERE id=?').get(id) as {ciphertext:Buffer;iv:Buffer;tag:Buffer},id+':original'):Buffer.from(decryptLocalSecret(JSON.parse(row.sealed),id+':original'),'base64');if(bytes.length!==original.bytes||createHash('sha256').update(bytes).digest('hex')!==original.sha256)throw failure('Original integrity check failed.',500);return{original,bytes};}
 trash(id:string,restore=false,expectedTrashAt?:string){return this.db.transaction(()=>{const original=this.get(id);if(!restore&&original.role==='record-body')throw failure('Move the saved record to Trash from its library.',403);if(expectedTrashAt!==undefined&&original.trashedAt!==expectedTrashAt)throw failure('This file moved again. Refresh Trash before changing it.',409);if(restore)delete original.trashedAt;else original.trashedAt ||=new Date().toISOString();this.db.prepare('UPDATE workspace_originals SET metadata=? WHERE id=?').run(JSON.stringify(original),id);return original;})();}
 remove(id:string,hash:string,expectedTrashAt?:string){const original=this.get(id);if(original.role==='record-body')throw failure('Manage the saved document in its editor.',403);if(!original.trashedAt||hash!==original.sha256||expectedTrashAt!==undefined&&original.trashedAt!==expectedTrashAt)throw failure('Move the original to Trash and confirm its exact content hash before permanent removal.',409);const large=(this.db.prepare('SELECT sealed FROM workspace_originals WHERE id=?').get(id) as {sealed:string}).sealed==='file/v1';this.db.transaction(()=>{const current=this.get(id);if(current.trashedAt!==original.trashedAt||current.sha256!==hash)throw failure('This file moved again. Refresh Trash before deleting it.',409);this.db.prepare('DELETE FROM workspace_original_bytes WHERE id=?').run(id);this.db.prepare('DELETE FROM workspace_originals WHERE id=?').run(id);})();
  // A large original's chunk files go with its row (largeOriginalStore.ts); the row is already gone, so a failed delete only leaves unreferenced files.
  if(large&&/^[0-9a-f-]{36}$/.test(id))rmSync(godsEyeDataPath('originals-large',id),{recursive:true,force:true});return true;}
}
// Old TIFFs were unknown and HEICs were classified as MP4. A read can
// serve their real type after integrity verification, without writing.
function pictureMetadata(original:RetainedOriginal,bytes:Buffer):RetainedOriginal{
 if(original.role||original.mapParent||original.buildingView)return original;
 const type=original.mimeType;
 if(type!=='application/octet-stream'&&type!=='audio/mp4'&&type!=='video/mp4')return original;
 const picture=pictureType(bytes.subarray(0,16));
 return picture==='image/heic'||picture==='image/tiff'?{...original,mimeType:picture}:original;
}
// Inline media is limited to recognizable audio/image signatures. Unknown and active
// documents are retained byte-for-byte but always served as downloads.
export function mediaType(b:Buffer,hint:string){
 // HEIC and AVIF use the same container signature as MP4. Match the image brand first.
 const picture=pictureType(b.subarray(0,16));if(picture==='image/webp'||picture==='image/avif'||picture==='image/bmp'||picture==='image/tiff'||picture==='image/heic')return picture;
 const start=b.subarray(0,16);if(start.toString('ascii',0,4)==='RIFF'&&start.toString('ascii',8,12)==='WAVE')return 'audio/wav';
 if(start.toString('ascii',0,4)==='OggS')return 'audio/ogg';if(start.toString('ascii',0,4)==='fLaC')return 'audio/flac';
 if(start.toString('ascii',0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224))return hint==='audio/aac'?'audio/aac':'audio/mpeg';
 if(start.toString('ascii',4,8)==='ftyp')return hint.startsWith('video/')?'video/mp4':'audio/mp4';if(start.subarray(0,4).equals(Buffer.from([26,69,223,163])))return hint.startsWith('video/')?'video/webm':'audio/webm';
 if(start.toString('ascii',0,6)==='GIF87a'||start.toString('ascii',0,6)==='GIF89a')return 'image/gif';
 if(start.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';if(b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';return 'application/octet-stream';
}
