const NAMES=new Intl.DisplayNames(['en'],{type:'region',fallback:'code'});
/** A country's name for its two-letter code, also for a code with a region ("US-CA"). Any other text stays as it is. */
export function countryName(code:string){
 if(!/^[a-z]{2}(-|$)/i.test(code))return code;
 try{return NAMES.of(code.slice(0,2).toUpperCase())||code;}catch{return code;}
}
