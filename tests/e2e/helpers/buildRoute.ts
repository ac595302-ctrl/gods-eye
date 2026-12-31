import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {Page} from '@playwright/test';

/** A folder of its own for the Build jobs of one test (src/features/neural-map/server/nodeBuildJobs.ts). It goes when the
 * test process ends. */
export function buildRoot(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ge-build-spec-'));
 process.once('exit',()=>fs.rmSync(root,{recursive:true,force:true}));
 return root;
}
/** Sends the page's Build requests (start, watch, stop, continue, remove) to a test's own Build server. */
export async function routeBuilds(page:Page,port:number|(()=>number),seen?:(request:import('@playwright/test').Request)=>void){
 await page.route('**/api/connectors/research/node-scene**',route=>{
  const request=route.request(),url=new URL(request.url());
  if(request.method()==='POST'&&url.pathname.endsWith('/node-scene'))seen?.(request);
  return route.continue({url:`http://127.0.0.1:${typeof port==='function'?port():port}${url.pathname}${url.search}`});
 });
}
