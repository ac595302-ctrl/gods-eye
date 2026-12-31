import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {useFileSystem} from '../src/hooks/useFileSystem';
import {useAppStore} from '../src/store/useAppStore';
let api!:ReturnType<typeof useFileSystem>;
function Probe(){api=useFileSystem();return null;}
const previous=useAppStore.getState(),fetchBefore=globalThis.fetch;let deletes=0;
globalThis.fetch=async(input,init)=>{assert.equal(init?.method,'DELETE');deletes++;return new Response(JSON.stringify({ok:true,sourceId:String(input).split('/').at(-1)}),{headers:{'Content-Type':'application/json'}});};
try{
 await import('../src/features/unified-memory/runtime/worldMemoryIngestBridge');
 useAppStore.setState({storage:{files:[],trash:[]},archivedStorage:{}});renderToStaticMarkup(createElement(Probe));
 const first=api.saveFile('First briefing','report-studio-report',{answer:'Retain A'},'Report Studio',{projectToWorldMemory:false});
 const second=api.saveFile('Second briefing','report-studio-report',{answer:'Retain B'},'Report Studio',{projectToWorldMemory:false});
 assert.equal(first.status,'created');assert.equal(second.status,'created');assert.notEqual(first.itemId,second.itemId);
 let files=useAppStore.getState().storage.files;assert.equal(files.length,2);assert.deepEqual(files.map(f=>f.content.data.answer),['Retain A','Retain B']);assert.notEqual(files[0].scope,files[1].scope);
 // A deliberately scoped save remains an update to that named artifact.
 const scopedA=api.saveFile('Pinned artifact','fixture',{v:1},'Fixture',{scope:'explicit-artifact',projectToWorldMemory:false});
 const scopedB=api.saveFile('Pinned artifact','fixture',{v:2},'Fixture',{scope:'explicit-artifact',projectToWorldMemory:false});assert.equal(scopedB.status,'updated');assert.equal(scopedA.itemId,scopedB.itemId);assert.equal(useAppStore.getState().storage.files.length,3);
 const legacy=['legacy-a','legacy-b'].map((id,index)=>({id,type:'file',timestamp:index,content:{name:id,type:'text/plain',data:'Retain legacy '+index,sourceApp:'Fixture',memoryProjection:'none'}}));
 useAppStore.setState({storage:{files:legacy,trash:[]},archivedStorage:{}});
 api.trashFile('legacy-a');api.trashFile('legacy-b');assert.equal(useAppStore.getState().storage.files.length,0);let trash=useAppStore.getState().storage.trash;assert.equal(trash.length,2,'legacy generic files do not replace each other in Trash');assert.deepEqual(trash.map(f=>f.id),['legacy-a','legacy-b']);assert.ok(trash.every(f=>f.content.memoryProjection==='none'));
 api.restoreFile('legacy-a');api.restoreFile('legacy-a');api.restoreFile('legacy-b');files=useAppStore.getState().storage.files;assert.equal(files.length,2,'rapid repeated restore reads live membership');assert.equal(useAppStore.getState().storage.trash.length,0);assert.deepEqual(files.map(f=>f.content.data),['Retain legacy 0','Retain legacy 1']);assert.ok(files.every(f=>f.content.memoryProjection==='none'));
 await Promise.resolve();assert.equal(deletes,0,'the server-rendered hook test never runs a browser Memory bridge or model request');
}finally{globalThis.fetch=fetchBefore;useAppStore.setState({storage:previous.storage,archivedStorage:previous.archivedStorage});}
console.log('Independent file identities, intentional scoped updates and lossless legacy Trash/Restore passed.');
