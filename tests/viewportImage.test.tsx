import assert from 'node:assert/strict';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';
import {test} from 'node:test';
test('decoded media retires offscreen, returns original source, and explicit capture restores it only within the target',{timeout:10000},async()=>{
 const dom=new JSDOM('<div id="a"></div><div id="b"></div>',{url:'http://localhost',pretendToBeVisual:true});
 const keys=['window','document','HTMLElement','IntersectionObserver','requestAnimationFrame','IS_REACT_ACT_ENVIRONMENT'];
 const previous=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 const observers:any[]=[];
 class Observer{target:any;retired=false;constructor(readonly callback:any){observers.push(this);}observe(target:any){this.target=target;}disconnect(){this.retired=true;}emit(value:boolean){this.callback([{isIntersecting:value}]);}}
 for(const [key,value]of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IntersectionObserver:Observer,requestAnimationFrame:dom.window.requestAnimationFrame.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
 const [{createRoot},{default:Image,captureViewportImages}]=await Promise.all([import('react-dom/client'),import('../src/components/media/ViewportImage')]);
 const a=dom.window.document.getElementById('a')!,b=dom.window.document.getElementById('b')!,rootA=createRoot(a),rootB=createRoot(b);
 try{
  await act(async()=>{rootA.render(<Image src="https://publisher.test/original-6mb.jpg" alt="Unchanged source" className="original-frame"/>);rootB.render(<Image src="https://publisher.test/private-view.jpg" alt="Other view"/>);});
  assert.equal(a.querySelector('img'),null);assert.ok(a.querySelector('[data-viewport-image="parked"]'));
  await act(async()=>observers.find(observer=>!observer.retired&&a.contains(observer.target)).emit(true));
  assert.equal(a.querySelector('img')?.src,'https://publisher.test/original-6mb.jpg');
  const first=a.querySelector('img');
  await act(async()=>rootA.render(<Image src="https://publisher.test/next-story.jpg" alt="Next story" className="original-frame"/>));
  assert.notEqual(a.querySelector('img'),first,'a new source gets a new element, so the previous picture never shows under the next story');
  assert.equal(a.querySelector('img')?.src,'https://publisher.test/next-story.jpg');
  const active=observers.find(observer=>!observer.retired&&a.contains(observer.target));await act(async()=>active.emit(false));assert.equal(a.querySelector('img'),null);
  await act(async()=>{await captureViewportImages(a,async()=>{assert.ok(a.querySelector('img'),'capture includes original media');assert.equal(b.querySelector('img'),null,'capture never wakes unrelated views');});});
  assert.equal(a.querySelector('img'),null,'capture retirement returns to viewport ownership');
  await act(async()=>{await assert.rejects(captureViewportImages(a,async()=>{throw Error('expected export failure');}),/expected/);});assert.equal(a.querySelector('img'),null,'failed capture also releases media');
  await act(async()=>active.emit(true));assert.equal(a.querySelector('img'),null,'retired observer callbacks cannot resurrect a presentation');
  const setTimer=dom.window.setTimeout,clearTimer=dom.window.clearTimeout;let loadDeadline:(()=>void)|undefined,cleared=false,unavailable=0;
  dom.window.setTimeout=((callback:any,delay:number,...args:any[])=>{if(delay===15000){loadDeadline=callback;return 91234;}return setTimer.call(dom.window,callback,delay,...args);}) as typeof dom.window.setTimeout;
  dom.window.clearTimeout=((id:number)=>{if(id===91234)cleared=true;else clearTimer.call(dom.window,id);}) as typeof dom.window.clearTimeout;
  await act(async()=>rootA.render(<Image src="https://publisher.test/hung.jpg" onLoadTimeout={()=>unavailable++}/>));
  assert.equal(loadDeadline,undefined,'parked images own no loading deadline');
  await act(async()=>observers.find(observer=>!observer.retired&&a.contains(observer.target)).emit(true));
  assert.ok(loadDeadline);await act(async()=>loadDeadline!());assert.equal(unavailable,1,'a stalled visible image has a finite fallback');
  await act(async()=>observers.find(observer=>!observer.retired&&a.contains(observer.target)).emit(false));assert.equal(cleared,true,'leaving the viewport retires its deadline');
  dom.window.setTimeout=setTimer;dom.window.clearTimeout=clearTimer;

  // A publisher's server can answer with a 1x1 picture. The app's image route gets the photo; a second 1x1 is a failure.
  let failed=0,loadedPhotos=0;
  await act(async()=>rootA.render(<Image src="https://publisher.test/one-pixel.jpg" observeViewport={false} onLoad={()=>loadedPhotos++} onError={()=>failed++}/>));
  const arrive=async(width:number,height:number)=>{const image=a.querySelector('img')!;Object.defineProperties(image,{naturalWidth:{configurable:true,value:width},naturalHeight:{configurable:true,value:height}});await act(async()=>{image.dispatchEvent(new dom.window.Event('load'));});};
  await arrive(1,1);
  assert.equal(new URL(a.querySelector('img')!.src).pathname,'/api/connectors/research/image');
  assert.equal(new URL(a.querySelector('img')!.src).searchParams.get('url'),'https://publisher.test/one-pixel.jpg');
  assert.deepEqual([loadedPhotos,failed],[0,0],'a stand-in is neither the photo nor a failure');
  await arrive(1,1);assert.deepEqual([loadedPhotos,failed],[0,1]);
  await act(async()=>rootA.render(<Image src="https://publisher.test/next.jpg" observeViewport={false} onLoad={()=>loadedPhotos++} onError={()=>failed++}/>));
  assert.equal(a.querySelector('img')!.src,'https://publisher.test/next.jpg','the next photo is asked for directly');
  await arrive(1200,800);assert.deepEqual([loadedPhotos,failed],[1,1]);

 }finally{await act(async()=>{rootA.unmount();rootB.unmount();});dom.window.close();for(const[key,descriptor]of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);}}
});
