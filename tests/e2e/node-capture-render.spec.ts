import {test,expect,type Page} from '@playwright/test';
import zlib from 'node:zlib';
import {decode} from 'fast-png';
import { openBuild } from './helpers/neuralMapBar';

// A SYNTHETIC Gaussian capture (a coloured sphere of oriented splats), imported into Build and drawn beside the map.
const props=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
function sphere(count:number){
 const head=Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${props.map(p=>`property float ${p}`).join('\n')}\nend_header\n`);
 const body=Buffer.alloc(count*props.length*4),golden=Math.PI*(3-Math.sqrt(5)),C0=0.28209479177387814;
 for(let i=0;i<count;i++){
  const y=1-2*(i+.5)/count,r=Math.sqrt(1-y*y),t=golden*i,n=[Math.cos(t)*r,y,Math.sin(t)*r];
  // Hue by height: warm at the top, cool below; stored as SH degree-0 coefficients.
  const rgb=[.5+.45*n[1],.45,.55-.4*n[1]].map(c=>(c-.5)/C0);
  // Rotate local Z (the thin axis) onto the outward normal.
  let q=[1+n[2],-n[1],n[0],0];const len=Math.hypot(...q);q=len<1e-6?[0,1,0,0]:q.map(v=>v/len);
  [n[0],n[1],n[2],...rgb,4,Math.log(.012),Math.log(.012),Math.log(.0015),...q].forEach((v,k)=>body.writeFloatLE(v,(i*props.length+k)*4));
 }
 return Buffer.concat([head,body]);
}
test('a retained capture is drawn as splats beside Build, with no model call',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});let models=0;
 await page.route('**/api/connectors/research/node-scene',r=>{models++;return r.abort();});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 await build.locator('input[type=file]').setInputFiles({name:'Sphere.ply',mimeType:'application/octet-stream',buffer:sphere(120_000)});
 await expect(build.getByRole('status').filter({hasText:'120,000 splats drawn as full Gaussians, base colour'})).toBeVisible({timeout:60_000});
 await expect(page.locator('canvas[data-capture-splats]').first()).toHaveAttribute('data-capture-splats','120000');
 const canvas=page.locator('canvas[data-gaussian-splats]').first();
 await expect.poll(async()=>Number(await canvas.getAttribute('data-gaussian-splats'))).toBe(120_000);
 // The map header names the Build renderer, not the empty graph engine's "building layout".
 await expect(page.getByTestId('neural-renderer-status')).toContainText('Build scene');
 await page.waitForTimeout(800);await page.screenshot({path:info.outputPath('synthetic-capture-sphere.png')});
 await build.getByRole('button',{name:'Collapse Build',exact:true}).click();await expect(build.getByRole('button',{name:/Build.*Sphere\.ply/})).toBeVisible();
 await build.getByRole('button',{name:/Build.*Sphere\.ply/}).click();
 await page.mouse.move(860,380);for(let i=0;i<6;i++){await page.mouse.wheel(0,-400);await page.waitForTimeout(120);}
 await page.waitForTimeout(800);await page.screenshot({path:info.outputPath('synthetic-capture-sphere-close.png')});
 expect(models,'capture content is never model input').toBe(0);
});

// Degree 3: each splat's colour depends on the direction it is seen from (red seen from +Z, blue from -Z, through the
// z-coefficient of degree 1 and a degree-3 term), so orbiting half way round must change the rendered colour.
function shSphere(count:number){
 const rest=Array.from({length:45},(_,i)=>'f_rest_'+i),names=[...props,...rest];
 const head=Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${names.map(p=>`property float ${p}`).join('\n')}\nend_header\n`);
 const body=Buffer.alloc(count*names.length*4),golden=Math.PI*(3-Math.sqrt(5));
 for(let i=0;i<count;i++){
  const y=1-2*(i+.5)/count,r=Math.sqrt(1-y*y),t=golden*i,n=[Math.cos(t)*r,y,Math.sin(t)*r];
  let q=[1+n[2],-n[1],n[0],0];const len=Math.hypot(...q);q=len<1e-6?[0,1,0,0]:q.map(v=>v/len);
  // Channel-major f_rest: coefficient 1 (the z term) of red +0.9 and blue -0.9.
  const sh=Array(45).fill(0);sh[0*15+1]=0.9;sh[2*15+1]=-0.9;
  [n[0],n[1],n[2],0,0,0,4,Math.log(.02),Math.log(.02),Math.log(.004),...q,...sh].forEach((v,k)=>body.writeFloatLE(v,(i*names.length+k)*4));
 }
 return Buffer.concat([head,body]);
}
// The mean colour of a screen region, from a real screenshot (reading a WebGL canvas back after it was presented is
// unreliable: its buffer may already be cleared).
const meanColour=async(page:Page,box:{x:number;y:number;width:number;height:number})=>{
 const png=decode(await page.screenshot({clip:box}));const channels=png.channels,data=png.data;let r=0,g=0,b=0;
 for(let k=0;k<data.length;k+=channels){r+=data[k];g+=data[k+1];b+=data[k+2];}const n=data.length/channels;return [r/n,g/n,b/n];
};
test('a degree-3 capture changes colour with the view, and orbiting re-sorts without a model call',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});let models=0;
 await page.route('**/api/connectors/research/node-scene',r=>{models++;return r.abort();});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 await build.locator('input[type=file]').setInputFiles({name:'Lit sphere.ply',mimeType:'application/octet-stream',buffer:shSphere(60_000)});
 await expect(build.getByRole('status').filter({hasText:'60,000 splats drawn as full Gaussians, view-dependent colour (degree 3)'})).toBeVisible({timeout:60_000});
 const canvas=page.locator('canvas[data-capture-splats]').first();await expect(canvas).toHaveAttribute('data-capture-sh-degree','3');
 await build.getByRole('button',{name:'Collapse Build',exact:true}).click();
 // The capture is framed in the middle of the visible stage (the canvas itself extends under the side panels).
 const box=(await page.locator('[data-neural-stage]').first().boundingBox())!,centre={x:box.x+box.width/2-40,y:box.y+box.height/2-40,width:80,height:80};
 await page.waitForTimeout(800);const before=await meanColour(page,centre);
 await page.screenshot({path:info.outputPath('synthetic-capture-sh-front.png')});
 expect(before[0]+before[1]+before[2],'the capture is drawn').toBeGreaterThan(60);
 // Orbit in quarter steps (a drag of a quarter of the view's height turns it about 90°), measuring each.
 const redShare=(c:number[])=>c[0]/(c[0]+c[2]+1),seen:number[][]=[];
 for(let step=0;step<2;step++){
  await page.mouse.move(box.x+box.width*.35,box.y+box.height*.4);await page.mouse.down();await page.mouse.move(box.x+box.width*.35+box.height*.25,box.y+box.height*.4,{steps:12});await page.mouse.up();
  await page.waitForTimeout(700);seen.push(await meanColour(page,centre));
 }
 await page.screenshot({path:info.outputPath('synthetic-capture-sh-orbited.png')});
 const change=Math.max(...seen.map(colour=>Math.abs(redShare(colour)-redShare(before))));
 expect(change,`colour depends on view: ${before} → ${seen.map(c=>c.map(Math.round).join(',')).join(' → ')}`).toBeGreaterThan(.12);
 expect(models,'capture content is never model input').toBe(0);
});

// Niantic .spz (gzip, version 2, degree 0): decoded while streaming and drawn like the others.
function spzSphere(count:number){
 const head=Buffer.alloc(16);head.writeUInt32LE(0x5053474e,0);head.writeUInt32LE(2,4);head.writeUInt32LE(count,8);head[12]=0;head[13]=12;
 const pos=Buffer.alloc(count*9),alpha=Buffer.alloc(count),colour=Buffer.alloc(count*3),scale=Buffer.alloc(count*3),rot=Buffer.alloc(count*3,128);
 const golden=Math.PI*(3-Math.sqrt(5)),fixed=(v:number,at:number)=>{const i=Math.round(v*4096)&0xffffff;pos[at]=i&255;pos[at+1]=(i>>8)&255;pos[at+2]=(i>>16)&255;};
 for(let i=0;i<count;i++){const y=1-2*(i+.5)/count,r=Math.sqrt(1-y*y),t=golden*i;fixed(Math.cos(t)*r,i*9);fixed(y,i*9+3);fixed(Math.sin(t)*r,i*9+6);
  alpha[i]=240;colour[i*3]=Math.round((0.15*((.85-.5)/0.28209479177387814)+.5)*255);colour[i*3+1]=Math.round((0.15*((.6-.5)/0.28209479177387814)+.5)*255);colour[i*3+2]=128;
  for(let k=0;k<3;k++)scale[i*3+k]=Math.round((Math.log(k===2?.006:.03)+10)*16);}
 return zlib.gzipSync(Buffer.concat([head,pos,alpha,colour,scale,rot]));
}
test('a .spz capture is decompressed and drawn as full Gaussians',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 await build.locator('input[type=file]').setInputFiles({name:'Sphere.spz',mimeType:'application/octet-stream',buffer:spzSphere(40_000)});
 await expect(build.getByRole('status').filter({hasText:'40,000 splats drawn as full Gaussians'})).toBeVisible({timeout:60_000});
 const canvas=page.locator('canvas[data-capture-splats]').first();await expect(canvas).toHaveAttribute('data-capture-splats','40000');
 await build.getByRole('button',{name:'Collapse Build',exact:true}).click();await page.waitForTimeout(800);
 const box=(await page.locator('[data-neural-stage]').first().boundingBox())!,colour=await meanColour(page,{x:box.x+box.width/2-40,y:box.y+box.height/2-40,width:80,height:80});
 expect(colour[0],'warm orange, as stored').toBeGreaterThan(colour[2]+20);
 await page.screenshot({path:info.outputPath('synthetic-capture-spz.png')});
});
