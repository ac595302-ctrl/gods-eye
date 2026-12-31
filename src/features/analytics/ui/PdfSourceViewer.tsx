import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,Minus,Plus,Scan} from 'lucide-react';
import {getDocument,GlobalWorkerOptions,type PDFDocumentProxy} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
GlobalWorkerOptions.workerSrc=pdfWorkerUrl;

/** One visible page and at most three small thumbnails; no hidden document renderer. */
function PageCanvas({document,page,width,label}:{document:PDFDocumentProxy;page:number;width:number;label:string}){
 const root=useRef<HTMLDivElement>(null),[error,setError]=useState('');
 useEffect(()=>{let disposed=false,render:ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']>|undefined;
  const canvas=window.document.createElement('canvas');canvas.setAttribute('aria-label',label);canvas.setAttribute('role','img');root.current?.replaceChildren(canvas);setError('');
  void document.getPage(page).then(async value=>{if(disposed)return;const base=value.getViewport({scale:1}),scale=width/base.width,viewport=value.getViewport({scale});
   if(viewport.width*viewport.height>25000000)throw Error('This page is too large to preview at this zoom.');
   const resolution=width>200?Math.min(window.devicePixelRatio||1,1.5,Math.sqrt(4000000/(viewport.width*viewport.height))):1;
   canvas.width=Math.floor(viewport.width*resolution);canvas.height=Math.floor(viewport.height*resolution);canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';
   const context=canvas.getContext('2d');if(!context)throw Error('Document canvas is unavailable.');
   render=value.render({canvas,canvasContext:context,viewport,transform:resolution===1?undefined:[resolution,0,0,resolution,0,0]});await render.promise;if(!disposed)canvas.dataset.rendered='true';
  }).catch(reason=>{if(!disposed&&reason.name!=='RenderingCancelledException')setError('Page preview could not render. Extracted text remains available.');});
  return()=>{disposed=true;render?.cancel();canvas.width=0;canvas.height=0;};
 },[document,page,width,label]);
 return <div ref={root} className="analytics-pdf-canvas" data-pdf-page={page}>{error&&<p role="alert">{error}</p>}</div>;
}
export default function PdfSourceViewer({sourceId,focusedPage,onText,onPage,fitInitially='width'}:{sourceId:string;focusedPage?:number;onText():void;onPage?(page:number):void;fitInitially?:'page'|'width'}){
 const [document,setDocument]=useState<PDFDocumentProxy|null>(null),[page,setPage]=useState(focusedPage||1),[error,setError]=useState(''),[width,setWidth]=useState(600),[height,setHeight]=useState(700),[ratio,setRatio]=useState(1.414),[fit,setFit]=useState<'page'|'width'>(fitInitially),[zoom,setZoom]=useState(1),root=useRef<HTMLDivElement>(null);
 useEffect(()=>{const controller=new AbortController();let task:ReturnType<typeof getDocument>|undefined;setError('');setDocument(null);
  void fetch('/api/analytics/sources/'+encodeURIComponent(sourceId)+'/original',{credentials:'same-origin',signal:controller.signal}).then(async response=>{if(!response.ok)throw Error('The saved PDF could not be opened.');const data=new Uint8Array(await response.arrayBuffer());if(controller.signal.aborted)return;task=getDocument({data,isEvalSupported:false,useSystemFonts:false,disableFontFace:true,enableXfa:false});const pdf=await task.promise;if(controller.signal.aborted){await pdf.destroy();return;}setDocument(pdf);const first=await pdf.getPage(1);if(!controller.signal.aborted){const viewport=first.getViewport({scale:1});setRatio(viewport.height/viewport.width);}}).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);});
  return()=>{controller.abort();void task?.destroy();};
 },[sourceId]);
 useEffect(()=>{if(focusedPage)setPage(focusedPage);},[focusedPage]);
 useEffect(()=>{setFit(fitInitially);setZoom(1);},[sourceId,fitInitially]);
 useEffect(()=>{if(!document)return;let stale=false;void document.getPage(Math.min(Math.max(1,page),document.numPages)).then(value=>{if(!stale){const viewport=value.getViewport({scale:1});setRatio(viewport.height/viewport.width);}}).catch(()=>{});return()=>{stale=true;};},[document,page]);
 useEffect(()=>{const target=root.current;if(!target)return;const observer=new ResizeObserver(entries=>{setWidth(Math.max(200,entries[0].contentRect.width-64));setHeight(Math.max(200,entries[0].contentRect.height-48));});observer.observe(target);return()=>observer.disconnect();},[document]);
 useEffect(()=>{onPage?.(Math.min(Math.max(1,page),document?.numPages||1));},[page,document?.numPages,onPage]);
 const safePage=Math.min(Math.max(1,page),document?.numPages||1),thumbnails=document?Array.from(new Set([1,Math.max(1,safePage-1),safePage,Math.min(document.numPages,safePage+1)])).slice(-3):[];
 return <div className="analytics-pdf-document">
  <div className="analytics-pdf-toolbar"><nav className="analytics-original-modes" aria-label="PDF source view"><button aria-pressed={true}>Original PDF</button><button aria-pressed={false} onClick={onText}>Extracted text</button></nav><div><button aria-label="Previous PDF page" disabled={!document||safePage<=1} onClick={()=>setPage(value=>value-1)}><ChevronLeft size={16}/></button><label>Page <input aria-label="Go to PDF page" type="number" min={1} max={document?.numPages||1} value={safePage} disabled={!document} onChange={event=>setPage(Math.min(document?.numPages||1,Math.max(1,Number(event.target.value)||1)))}/> of {document?.numPages||'…'}</label><button aria-label="Next PDF page" disabled={!document||safePage>=document.numPages} onClick={()=>setPage(value=>value+1)}><ChevronRight size={16}/></button></div><div><button aria-label="Zoom PDF out" disabled={zoom<=.6} onClick={()=>setZoom(value=>Math.max(.6,value-.2))}><Minus size={14}/></button><span>{zoom===1?(fit==='page'?'Fit page':'Fit width'):Math.round(zoom*100)+'%'}</span><button aria-label="Zoom PDF in" disabled={zoom>=1.8} onClick={()=>setZoom(value=>Math.min(1.8,value+.2))}><Plus size={14}/></button><button aria-label={fit==='page'?'Fit PDF page width':'Fit whole PDF page'} onClick={()=>{setZoom(1);setFit(value=>value==='page'?'width':'page');}}><Scan size={15}/></button></div></div>
  {error?<p role="alert" className="analytics-pdf-error">{error} Extracted text still shows its passages.</p>:!document?<div className="analytics-source-wait" role="status">Opening original PDF…</div>:<div className="analytics-pdf-body"><nav className="analytics-pdf-thumbnails" aria-label="PDF page thumbnails">{thumbnails.map(number=><button key={number} aria-label={'Open PDF page '+number} aria-pressed={safePage===number} onClick={()=>setPage(number)}><PageCanvas document={document} page={number} width={72} label={'Thumbnail of PDF page '+number}/><span>{number}</span></button>)}</nav><div ref={root} className="analytics-pdf-scroll"><PageCanvas document={document} page={safePage} width={(fit==='page'?Math.min(width,height/ratio):width)*zoom} label={'Original PDF page '+safePage}/></div></div>}
 </div>;
}
