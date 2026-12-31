/** Indexed semantic subtype, shared by schema and collection reads. */
export function librarySubtypeSql(alias=''){
 const prefix=alias?alias+'.':'';
 return "lower(coalesce(nullif("+prefix+"subtype,''),json_extract("+prefix+"metadata_json,'$.objectType'),''))";
}
