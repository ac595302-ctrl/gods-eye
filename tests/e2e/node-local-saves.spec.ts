import {test,expect} from '@playwright/test';
import { clearMap, openBuild } from './helpers/neuralMapBar';
test('local translated constructs save complete geometry, reopen after reload and remain readable in Unified Files',async({page})=>{
 test.setTimeout(180000);await page.setViewportSize({width:1600,height:1000});let modelCalls=0;
 await page.route('**/api/connectors/research/node-scene',route=>{modelCalls++;return route.abort();});
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{engines:[],scope:{}}}));
 await page.goto('/dashboard/neural-map');
 const studio=page.getByRole('region',{name:'Build',exact:true}),engine=page.getByTestId('node-engine');
 await expect(studio.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});await openBuild(page);
 const examples=[{button:/^mRNA/,title:'Human beta-globin',count:'93 nodes',formation:'codons',view:'Reading it'}, {button:/^Soccer tactics/,title:'4-3-3 against 4-4-2',count:'22 nodes',formation:'attack',view:'Pushed up'}, {button:/^3D simulation/,title:'Cloth over a sphere',count:'3,136 nodes',formation:'step-29',view:''}];
 for(const item of examples){
  await studio.getByRole('button',{name:/Examples & saved constructs/}).click();await studio.getByRole('button',{name:item.button}).click();
  await expect(engine.getByTestId('node-count')).toContainText(item.count,{timeout:30000});
  const save=studio.getByRole('button',{name:'Save to Unified Memory',exact:true});await expect(save).toBeVisible();await save.click();await expect(studio.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:45000});
  const storage=await page.evaluate(()=>JSON.parse(localStorage.getItem('gods-eye-storage')||'{}'));expect(storage?.state?.storage?.['node-scenes']||[],'canonical saving must not add a second full localStorage construct').toHaveLength(0);
  await page.reload();await expect(engine.getByTestId('node-count')).toContainText(item.count,{timeout:40000});await expect(save).toBeDisabled();
  if(item.view){await engine.getByRole('button',{name:item.view,exact:true}).click();await expect(engine).toHaveAttribute('data-formation',item.formation);}else{await engine.getByRole('slider',{name:'Step'}).fill('29');await expect(engine).toHaveAttribute('data-formation','step-29');}
  await clearMap(page);await expect(engine).toHaveCount(0);
 }
 // Read complete metadata in the other canonical consumer, without generating geometry there.
 await page.goto('/dashboard/files');await page.getByLabel('Search your library').fill('Cloth over a sphere');const library=page.getByTestId('canonical-library');await library.getByRole('button',{name:/Node construct.*Cloth over a sphere/}).click({timeout:20000});const details=library.getByRole('region',{name:'Saved construct'});await expect(details).toContainText('3,136');await expect(details).toContainText('Step 30');await details.getByText('Calculation inputs',{exact:true}).click();await expect(details).toContainText('cloth · version 1');await expect(details.getByRole('button',{name:'Refine construct'})).toHaveCount(0);await details.getByRole('button',{name:'Open construct',exact:true}).click();await expect(engine.getByTestId('node-count')).toContainText('3,136 nodes',{timeout:40000});await expect(studio.getByRole('button',{name:'Save to Unified Memory',exact:true})).toBeDisabled();expect(modelCalls).toBe(0);
 const catalog=await page.request.get('/api/world-memory/objects?collection=all&policyProfile=operator-catalog&query=Cloth%20over%20a%20sphere&limit=20');const objects=(await catalog.json()).objects.filter((item:any)=>item.metadata?.sourceApp==='node-scenes');expect(objects).toHaveLength(1);
 const object=objects[0];const source=await page.request.get(`/api/world-memory/records/${object.id}/source-data?${new URLSearchParams({sourceId:object.metadata.originSourceId,namespace:object.metadata.payloadNamespace})}`);expect(source.ok()).toBe(true);const content=(await source.json()).content;expect(content.snapshot.scene.formations).toHaveLength(30);expect(content.snapshot.scene.nodes).toHaveLength(3136);expect(content.snapshot.buffers).toHaveLength(31);
});
