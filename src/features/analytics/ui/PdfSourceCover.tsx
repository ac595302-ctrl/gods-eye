import {useEffect,useState} from 'react';
import {FileText} from 'lucide-react';
import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
let previewQueue:Promise<unknown>=Promise.resolve();
/** Visible covers render serially, then release PDF bytes, page and worker. */
export default function PdfSourceCover({sourceId}:{sourceId:string}){
 const [url,setUrl]=useState(''),[error,setError]=useState(false);
 useEffect(()=>{const controller=new AbortController();let task:ReturnType<typeof getDocument>|undefined,ownedUrl='';
  const render=async()=>{if(controller.signal.aborted)return;
   try{const response=await fetch('/api/analytics/sources/'+encodeURIComponent(sourceId)+'/original',{credentials:'same-origin',signal:controller.signal});if(!response.ok)throw Error('Preview unavailable.');const data=new Uint8Array(await response.arrayBuffer());controller.signal.throwIfAborted();task=getDocument({data,isEvalSupported:false,disableFontFace:true,useSystemFonts:false,enableXfa:false});const pdf=await task.promise;controller.signal.throwIfAborted();const page=await pdf.getPage(1),base=page.getViewport({scale:1}),viewport=page.getViewport({scale:160/base.width});if(viewport.width*viewport.height>200000)throw Error('Page thumbnail exceeds preview limit.');const canvas=document.createElement('canvas');canvas.width=Math.floor(viewport.width);canvas.height=Math.floor(viewport.height);await page.render({canvas,canvasContext:canvas.getContext('2d')!,viewport}).promise;controller.signal.throwIfAborted();const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));canvas.width=0;canvas.height=0;if(!blob)throw Error('No preview.');controller.signal.throwIfAborted();ownedUrl=URL.createObjectURL(blob);setUrl(ownedUrl);
   }catch{if(!controller.signal.aborted)setError(true);}finally{await task?.destroy();task=undefined;}
  };previewQueue=previewQueue.then(render,render);
  return()=>{controller.abort();void task?.destroy();if(ownedUrl)URL.revokeObjectURL(ownedUrl);};
 },[sourceId]);
 return url?<img src={url} alt="First page of the PDF"/>:<div className="analytics-cover-fallback"><FileText size={24}/><span>{error?'Open document to inspect':'Rendering original…'}</span></div>;
}
