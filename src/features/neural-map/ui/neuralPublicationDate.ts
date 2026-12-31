/** Preserve the precision the publisher supplied; a calendar day has no clock. */
export function neuralPublicationDate(raw:unknown){
 if(typeof raw!=='string'||!raw.trim())return;
 const timestamp=Date.parse(raw);if(!Number.isFinite(timestamp))return;
 const dayOnly=/^\d{4}-\d{2}-\d{2}$/.test(raw);
 if(dayOnly&&new Date(timestamp).toISOString().slice(0,10)!==raw)return;
 return {timestamp,dayOnly,dateTime:dayOnly?raw:new Date(timestamp).toISOString(),label:new Date(timestamp).toLocaleString('en-US',{timeZone:'UTC',month:'short',day:'numeric',...(dayOnly?{year:'numeric'}:{hour:'2-digit',minute:'2-digit',hour12:false})})};
}
