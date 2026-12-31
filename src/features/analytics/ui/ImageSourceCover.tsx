import {useEffect,useState} from 'react';
import {FileImage} from 'lucide-react';
let queue:Promise<unknown>=Promise.resolve();
/** Small covers only; decoded original images never accumulate in the library. */
export default function ImageSourceCover({id,name}:{id:string;name:string}){
 const [url,setUrl]=useState('');
 useEffect(()=>{const controller=new AbortController();let owned='';const read=async()=>{if(controller.signal.aborted)return;try{const response=await fetch('/api/analytics/sources/'+encodeURIComponent(id)+'/cover',{signal:controller.signal,credentials:'same-origin'});if(!response.ok)throw Error();const blob=await response.blob();controller.signal.throwIfAborted();owned=URL.createObjectURL(blob);setUrl(owned);}catch{}};queue=queue.then(read,read);return()=>{controller.abort();if(owned)URL.revokeObjectURL(owned);};},[id]);
 return url?<img src={url} alt={'Picture: '+name}/>:<div className="analytics-cover-fallback"><FileImage size={24}/><span>Original picture saved</span></div>;
}
