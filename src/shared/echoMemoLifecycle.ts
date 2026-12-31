export const ECHO_MEMO_PREFIX='wm_app_data_files_';
export const ECHO_MOVE_REASON='echo_memo_move_v1:';
export const ECHO_DELETE_REASON='echo_memo_delete_v1:';
export const echoMemoId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9._:-]{1,180}$/.test(id);
export const echoMemoSourceId=(id:string)=>ECHO_MEMO_PREFIX+id;
export const echoMemoReason=(reason:unknown):reason is string=>typeof reason==='string'&&
  (reason.startsWith(ECHO_MOVE_REASON)||reason.startsWith(ECHO_DELETE_REASON));
export interface EchoMemoLifecycle {
  id:string;
  state:'live'|'trashed'|'absent'|'deleted'|'unavailable';
  revision:number|null;
  pin:string|null;
  bodyDigest?:string;
  matchesLocal?:boolean;
  localOnly?:boolean;
}
export const isEchoMemoContent=(content:unknown):boolean=>{
 const app=(content as {sourceApp?:unknown}|null)?.sourceApp;
 return app==='ECHO MEMOS'||app==='echo-memos';
};
