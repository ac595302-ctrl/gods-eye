import {test,expect} from '@playwright/test';
import {gzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import { openBuild } from './helpers/neuralMapBar';
const splat=Buffer.alloc(96);for(let i=0;i<3;i++){splat.writeFloatLE(i,i*32);splat.writeFloatLE(.1,i*32+12);splat.fill(255,i*32+24,i*32+28);}
const properties=['x','y','z','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','opacity','f_dc_0','f_dc_1','f_dc_2'];
const ply=Buffer.concat([Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 3\n'+properties.map(name=>'property float '+name+'\n').join('')+'end_header\n'),Buffer.alloc(3*properties.length*4)]);
const unpacked=Buffer.alloc(16+27);unpacked.writeUInt32LE(0x5053474e,0);unpacked.writeUInt32LE(2,4);unpacked.writeUInt32LE(3,8);unpacked[13]=12;const spz=gzipSync(unpacked);

test('capture intake: picker, drop and paste retain originals, save/reopen in Memory, and disclose CAD exclusions',async({page,request},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1500,height:1000});let models=0;
 await page.route('**/api/connectors/research/node-scene',r=>{models++;return r.abort();});
 await page.goto('/dashboard/neural-map');const build=page.getByRole('region',{name:'Build',exact:true});
 await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:30_000});await openBuild(page);
 await build.locator('input[type=file]').setInputFiles({name:'Room.splat',mimeType:'application/octet-stream',buffer:splat});
 await expect(build.getByRole('status').filter({hasText:'retained capture'})).toBeVisible();
 async function transfer(name:string,bytes:Buffer,event:'drop'|'paste'){
  await build.getByLabel('What should the nodes build?').evaluate((area,{name,bytes,event})=>{
   const data=new DataTransfer();data.items.add(new File([new Uint8Array(bytes)],name,{type:'application/octet-stream'}));
   area.dispatchEvent(event==='drop'?new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}):new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },{name,bytes:[...bytes],event});
 }
 await transfer('Room.ply',ply,'drop');await expect(build.getByRole('status').filter({hasText:'2 retained captures'})).toBeVisible();
 await transfer('Room.spz',spz,'paste');await expect(build.getByRole('status').filter({hasText:'3 retained captures'})).toBeVisible();
 await build.getByRole('button',{name:/Scene parts/}).click();
 const outliner=build.getByRole('region',{name:'Scene constructs and node editing'});
 await expect(outliner).toContainText('3 splats · retained capture');
 await outliner.getByRole('combobox',{name:'Capture orientation'}).selectOption('z-up');
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();
 await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30_000});
 const rows=(await(await request.get('/api/world-memory/objects?collection=sources&query=Room&limit=30')).json()).objects.filter((row:any)=>row.metadata?.sourceApp==='node-scenes');expect(rows).toHaveLength(1);
 const source=await(await request.get(`/api/world-memory/records/${rows[0].id}/source-data?${new URLSearchParams({sourceId:rows[0].metadata.originSourceId,namespace:rows[0].metadata.payloadNamespace})}`)).json();
 expect(source.content.constructVersion).toBe(4);expect(source.content.originalIds).toHaveLength(3);expect(source.content.composedScene.constructs).toHaveLength(3);
 const originalIds=source.content.originalIds;
 await page.reload();await expect(build.getByRole('status').filter({hasText:'3 retained captures'})).toBeVisible({timeout:30_000});
 await build.getByRole('button',{name:/Scene parts/}).click();await expect(outliner.getByRole('combobox',{name:'Capture orientation'})).toHaveValue('z-up');
 const [download]=await Promise.all([page.waitForEvent('download'),outliner.getByRole('link',{name:'Download original Room.spz'}).click()]);expect(readFileSync((await download.path())!).equals(spz)).toBe(true);
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();await build.getByRole('button',{name:/Rubber duck/}).click();
 await expect(page.getByTestId('node-engine')).toBeVisible({timeout:30_000});await expect(build.getByRole('status').filter({hasText:'3 retained captures'})).toBeVisible();
 const [cad]=await Promise.all([page.waitForEvent('download'),build.getByRole('combobox',{name:/Export/}).selectOption('scad')]);expect(readFileSync((await cad.path())!,'utf8')).toContain('OpenSCAD');
 await expect(build).toContainText('3 captures were left out');
 await build.getByRole('button',{name:'Save to Unified Memory',exact:true}).click();await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:30_000});
 await page.goto('/dashboard/files');await page.getByLabel('Search your library').fill('Room');const library=page.getByTestId('canonical-library');await library.getByRole('button',{name:/Node construct.*Room/}).click({timeout:20_000});
 const detail=library.getByRole('region',{name:'Saved construct'});await expect(detail.getByRole('region',{name:'Retained captures'})).toContainText('Room.ply');await expect(detail).toContainText('excluded from CAD and mesh exports');
 await page.screenshot({path:info.outputPath('synthetic-captures-unified-files.png')});
 // Withdrawing the exact original hides the specialized inspector; restoring it recovers the same source.
 await request.post('/api/workspace/originals/'+originalIds[0]+'/trash');await page.reload();
 await expect(page.getByRole('region',{name:'Saved construct'}).getByRole('alert')).toContainText('exact original',{timeout:15_000});
 await request.post('/api/workspace/originals/'+originalIds[0]+'/restore');await page.reload();
 await expect(page.getByRole('region',{name:'Retained captures'})).toContainText('Room.splat',{timeout:15_000});
 for(const id of originalIds)expect((await request.get('/api/workspace/originals/'+id+'/content')).ok()).toBe(true);
 expect(models,'no capture bytes or model calls').toBe(0);
});
