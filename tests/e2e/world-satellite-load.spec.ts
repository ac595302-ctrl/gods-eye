import {test,expect} from '@playwright/test';
// These measure Google-drawn markers and models, which every look but Construct (the default) draws.
test.beforeEach(({page})=>page.addInitScript(()=>localStorage.setItem('world-map-theme-v2','ops')));

/** Synthetic element sets: realistic orbits per group, more than each group's display limit. */
function elements(group:string){
 const kinds:Record<string,{count:number;motion:number[];inclination:number[]}>={
  stations:{count:260,motion:[15.5,14.1,13.7],inclination:[51.6,98,66]},
  gps:{count:60,motion:[2.0056],inclination:[55]},
  weather:{count:120,motion:[14.2,1.0027],inclination:[98.7,0.1]},
  starlink:{count:420,motion:[15.06],inclination:[53,43,70]},
 };
 const kind=kinds[group],base={stations:10000,gps:20000,weather:30000,starlink:40000}[group as 'gps'];
 return Array.from({length:kind.count},(_,i)=>({OBJECT_NAME:`${group.toUpperCase()} FIXTURE ${i}`,OBJECT_ID:`2026-${String(i%999).padStart(3,'0')}A`,EPOCH:new Date(Date.now()-3600_000).toISOString().replace('Z',''),
  MEAN_MOTION:kind.motion[i%kind.motion.length],ECCENTRICITY:.0007,INCLINATION:kind.inclination[i%kind.inclination.length],RA_OF_ASC_NODE:(i*137.5)%360,ARG_OF_PERICENTER:(i*61)%360,MEAN_ANOMALY:(i*222.5)%360,
  EPHEMERIS_TYPE:0,CLASSIFICATION_TYPE:'U',NORAD_CAT_ID:base+i,ELEMENT_SET_NO:999,REV_AT_EPOCH:1,BSTAR:.0001,MEAN_MOTION_DOT:.00001,MEAN_MOTION_DDOT:0}));
}

for(const mode of [{name:'performance mode (default)',query:'',least:250},{name:'full',query:'?full',least:600}])
test(`satellite tick cost with four groups and 720 news points, ${mode.name}`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/api/world-view/satellites'){const group=url.searchParams.get('group')!;return route.fulfill({json:{group,label:group,fetchedAt:new Date().toISOString(),elements:elements(group),attribution:'Synthetic'}});}
  return route.fulfill({status:503,json:{error:'Isolated satellite load fixture'}});
 });
 await page.goto('/tests/e2e/fixtures/world-satellite-load.html'+mode.query);
 const markers=page.locator('gmp-marker-3d-interactive[title*="FIXTURE"]');
 const models=page.getByLabel('Schematic satellite models');
 await expect.poll(async()=>Number(await models.getAttribute('data-model-count').catch(()=>0)),{timeout:60_000}).toBeGreaterThanOrEqual(mode.least);
 // A drawn satellite, and a news record drawn by the overlay, keeps no marker of the map library.
 await expect.poll(()=>markers.count()).toBe(0);
 await expect.poll(()=>page.locator('gmp-marker-3d-interactive').count()).toBe(0);
 await page.waitForTimeout(3000);
 const gl=await page.evaluate(()=>{const c=document.createElement('canvas').getContext('webgl2')!;const info=c.getExtension('WEBGL_debug_renderer_info');return info?c.getParameter(info.UNMASKED_RENDERER_WEBGL):'unknown';});
 const cdp=await page.context().newCDPSession(page);await cdp.send('Performance.enable');
 const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
 const sample=async(seconds:number)=>{
  await page.evaluate(()=>{const w=window as any;w.longTasks=[];w.frames=[];w.observer?.disconnect();w.observer=new PerformanceObserver(list=>{for(const e of list.getEntries())w.longTasks.push(e.duration);});w.observer.observe({type:'longtask'});
   w.sampling=true;let last=performance.now();const step=(now:number)=>{w.frames.push(now-last);last=now;if(w.sampling)requestAnimationFrame(step);};requestAnimationFrame(step);});
  const before=await metrics(),writes=await page.evaluate(()=>(window as any).positionWrites);
  await page.waitForTimeout(seconds*1000);
  const after=await metrics();
  const result=await page.evaluate(()=>{const w=window as any;w.sampling=false;const frames=[...w.frames].sort((a,b)=>a-b);return {writes:w.positionWrites,longTasks:w.longTasks as number[],frames:frames.length,p95:frames[Math.floor(frames.length*.95)],max:frames.at(-1),slow:frames.filter(f=>f>25).length};});
  const per=(name:string)=>Math.round((after[name]-before[name])/seconds*1000*10)/10;
  return {seconds,markers:await markers.count(),positionWritesPerSecond:Math.round((result.writes-writes)/seconds),mainThreadMsPerSecond:per('TaskDuration'),scriptMsPerSecond:per('ScriptDuration'),styleMsPerSecond:per('RecalcStyleDuration'),layoutMsPerSecond:per('LayoutDuration'),
   longTasks:result.longTasks.length,longTaskMaxMs:Math.round(Math.max(0,...result.longTasks)),frameP95Ms:Math.round(result.p95*10)/10,frameMaxMs:Math.round(result.max),framesOver25Ms:result.slow,heapMB:Math.round(after.JSHeapUsedSize/1048576)};
 };
 const native=await sample(20);
 // A camera drag: the map reports a new view on every frame and the models overlay follows it.
 const spin=(on:boolean)=>page.evaluate(on=>{const w=window as any,map=w.globeFixtureMap;w.spinning=on;if(!on)return;let lng=0;const turn=()=>{if(!w.spinning)return;lng=(lng+.4)%360;map.center={lat:20,lng:lng-180,altitude:0};map.dispatchEvent(new Event('gmp-centerchange'));requestAnimationFrame(turn);};requestAnimationFrame(turn);},on);
 await spin(true);const drag=await sample(10);await spin(false);
 await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
 const throttled=await sample(20);
 await spin(true);const throttledDrag=await sample(10);await spin(false);
 console.log('SATELLITE-LOAD '+JSON.stringify({mode:mode.name,renderer:gl,native,drag,cpu4x:throttled,cpu4xDrag:throttledDrag}));
 expect(errors).toEqual([]);
 if(process.env.SATELLITE_LOAD_SHOT){await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});await page.screenshot({path:process.env.SATELLITE_LOAD_SHOT.replace('.png',mode.query?'-full.png':'-default.png')});}
});
