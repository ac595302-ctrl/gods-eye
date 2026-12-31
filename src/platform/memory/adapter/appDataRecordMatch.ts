/** Explicit IDs never fall through to a type match. A scope is an owner's
 * replaceable document identity; type alone is a classification, not identity. */
export function findAppDataRecord<T extends {id:string;type:string;scope?:string}>(items:T[],data:{id?:string;scope?:string;type:string}){
 if(data.id)return items.find(item=>item.id===data.id);
 if(data.scope)return items.find(item=>item.scope===data.scope);
 if(data.type==='session')return items.find(item=>item.type==='session');
 return undefined;
}
