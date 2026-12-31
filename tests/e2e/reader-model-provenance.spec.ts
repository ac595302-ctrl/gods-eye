import {test,expect} from '@playwright/test';
import {normalizeKnowledgeExtractionPacket} from '../../src/features/article-reader/runtime/readerKnowledgePacket';
test('Reader shows the actual saved provider independently from the current Settings choice',async({page},info)=>{
  let generations=0;
  // The saved result comes from canonical Memory (F-093); the warm local copy is not the authority.
  await page.route('**/api/**',route=>{const url=new URL(route.request().url());if(url.pathname==='/api/ai/generate')generations++;
    if(url.pathname.endsWith('/reader-analysis/cache')){const input=route.request().postDataJSON();return route.fulfill({json:{analysis:{strategicImpact:['Canonical OpenRouter impact.'],entityRadar:[],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed.',secondaryRisks:[],mitigation:'Verify source.'},memoryRetention:{status:'retained',objectId:'wmobj_fixture_reader',analysisVersionId:'reader_version_fixture'},knowledge:normalizeKnowledgeExtractionPacket({synopsis:'Canonical OpenRouter impact.'},{kind:'article',title:input.title,url:input.url,content:input.content,modelRoute:'openrouter:captured-fixture'})}}});}
    return route.fulfill({status:503,json:{error:'No live model/source call in this cached qualification'}});});
  await page.setViewportSize({width:1440,height:1000});await page.goto('/tests/e2e/fixtures/article-reader.html?cached&provenance');
  await expect(page.getByText('Canonical OpenRouter impact.',{exact:true}).first()).toBeVisible();
  const model=page.getByLabel('Reader analysis model');await expect(model).toBeVisible();await expect(model).toContainText('Result from: OpenRouter · captured-fixture');await expect(model).toContainText('Saved analysis');
  await expect(model).not.toContainText('Settings → Neural');
  await expect(model).not.toContainText('Result from: Gemini');expect(generations).toBe(0);
  await page.screenshot({path:info.outputPath('reader-actual-provider-cached-fixture.png')});
});

test('Reader retains an explicit OpenRouter summary and its real route without running on settings changes',async({page},info)=>{
  const generations:any[]=[];
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/research/engines'))return route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'gpt-6-luna',name:'GPT-6-Luna',efforts:['low','medium','high'],defaultEffort:'medium'}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}});
    if(url.pathname==='/api/ai/models')return route.fulfill({json:{provider:'openrouter',models:[{id:'fixture/current',name:'Current fixture model'}]}});
    if(url.pathname==='/api/config/keys')return route.fulfill({json:{keys:[{key:'OPENROUTER_API_KEY',configured:true}]}});
    if(url.pathname==='/api/ai/status')return route.fulfill({json:{providers:[{provider:'openrouter',available:true,configured:true}]}});
    if(url.pathname==='/api/ai/chat/stream'){
      generations.push(route.request().postDataJSON());
      return route.fulfill({contentType:'text/event-stream',body:'event: delta\ndata: '+JSON.stringify({type:'delta',channel:'content',text:JSON.stringify({strategicImpact:['Reported entry deadlines guide preparation.'],entityRadar:[],chronology:[],threatMatrix:{riskLevel:'UNKNOWN',primaryVector:'Not assessed',secondaryRisks:[],mitigation:'Check source'},knowledge:{synopsis:'The article reports an awards entry window.'}})})+'\n\nevent: done\ndata: {"type":"done","finishReason":"stop"}\n\n'});
    }
    return route.fulfill({status:503,json:{error:'Outside isolated summary fixture'}});
  });
  await page.setViewportSize({width:1440,height:1000});await page.goto('/tests/e2e/fixtures/article-reader.html');
  await page.getByRole('button',{name:'Article analysis settings',exact:true}).click();
  const settings=page.getByRole('region',{name:'Article summary settings'});
  await settings.getByLabel('Article summary provider').selectOption('openrouter');
  await settings.getByRole('button',{name:'openrouter model',exact:true}).click();
  await page.getByRole('dialog',{name:'openrouter models'}).getByRole('button',{name:'Current fixture model',exact:true}).click();
  expect(generations).toHaveLength(0);
  await page.screenshot({path:info.outputPath('reader-openrouter-settings-synthetic.png')});
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Analyze article',exact:true}).click();
  await expect(page.getByLabel('Reader analysis model')).toContainText('OpenRouter · fixture/current');
  expect(generations).toHaveLength(1);expect(generations[0].provider).toBe('openrouter');expect(generations[0].model).toBe('fixture/current');
  await page.screenshot({path:info.outputPath('reader-openrouter-result-synthetic.png')});
});
