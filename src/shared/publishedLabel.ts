/** A time alone reads as today, so anything older names its date. Takes epoch milliseconds or a date string. */
export function publishedLabel(value:number|string,now=new Date()):string{
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return 'Time unknown';
 return date.toDateString()===now.toDateString()
  ?date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})
  :date.toLocaleDateString([],{month:'short',day:'numeric',year:date.getFullYear()===now.getFullYear()?undefined:'numeric'});
}
