export type LibraryListItem<T>={kind:'record';record:T}|{kind:'group';key:string;records:T[]};

/** Runs of automatic saves become one row, so what a person kept isn't buried by what the app
 * kept for them. Nothing is hidden for good: a group opens, and order stays as loaded. */
export function groupAutomaticRecords<T extends {id:string}>(records:readonly T[],isAutomatic:(record:T)=>boolean,minimum=2):LibraryListItem<T>[]{
 const items:LibraryListItem<T>[]=[];
 let run:T[]=[];
 const flush=()=>{
  if(run.length>=minimum)items.push({kind:'group',key:run[0].id,records:run});
  else for(const record of run)items.push({kind:'record',record});
  run=[];
 };
 for(const record of records){
  if(isAutomatic(record))run.push(record);
  else{flush();items.push({kind:'record',record});}
 }
 flush();
 return items;
}
