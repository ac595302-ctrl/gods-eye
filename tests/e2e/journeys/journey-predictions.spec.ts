import {expect,test} from '@playwright/test';

// Predictions, whole journey on the real app server with private temporary data: news is
// admitted through the real route and its person linked -> the person is found as a subject
// -> Check evidence freezes a pack (no model call) -> Predict runs Predict, Critic, Revise and
// Recommend on the server's fixed test model (no network, no paid call) with real step
// progress -> the saved prediction shows cited evidence, the critic and a recommendation ->
// Accept records a decision only -> the outcome is recorded and the list marks it correct.
test('journey: predictions from evidence to a recorded, resolved outcome',async({page,request})=>{
 const external:string[]=[];
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost'].includes(url.hostname))return route.fallback();external.push(url.hostname);return route.abort();});
 await page.route('**/api/connectors/research/engines**',route=>route.fulfill({json:{engines:[{id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture model',efforts:['low']}]}],scope:{gmail:{granted:false,labelIds:[]},x:{granted:false}}}}));
 await page.setViewportSize({width:1500,height:950});

 // 1. Evidence: two reports about one person, admitted and linked by the real server.
 const article=(id:number,title:string,snippet:string)=>({id:`journey-predict-${id}`,title,link:`https://example.test/journey-predict-${id}`,pubDate:'2026-11-08T10:00:00.000Z',source:'Fixture Wire',sourceId:'fixture-wire',contentSnippet:snippet,category:'WORLD',provider:'rss'});
 const admitted=await request.post('/api/news/canonical/auto-project-batch',{data:{topic:'WORLD',articles:[
  article(1,'President Donald J. Trump announces a port policy review','President Donald J. Trump announced a review of port policy for all coastal terminals.'),
  article(2,'President Trump schedules the port policy decision for December','President Trump scheduled the port policy decision for December, officials said.')]}});
 expect([200,201]).toContain(admitted.status());
 expect((await request.post('/api/news/canonical/actors/repair',{data:{dryRun:false,limit:25}})).ok()).toBe(true);
 await expect.poll(async()=>(await(await request.get('/api/predictions/subjects?q=Trump')).json()).subjects.length,{timeout:10_000}).toBeGreaterThan(0);

 // 2. The screen: find the subject, write a closed question, check the evidence.
 await page.goto('/dashboard/predictions');
 const sections=page.getByRole('navigation',{name:'Predictions sections'});
 await expect(sections.getByRole('button',{name:'Ask',exact:true})).toHaveAttribute('aria-current','page');
 await page.getByRole('textbox',{name:'Question'}).fill('Will the port policy decision be announced by the date below?');
 await page.getByRole('button',{name:'What it is about'}).click();
 await page.getByRole('textbox',{name:'Find the subject'}).fill('Trump');
 await page.getByRole('listbox',{name:'Subjects'}).getByRole('option').first().click();
 await expect(page.locator('.predictions-subject-chip')).toContainText('Donald Trump');
 await page.keyboard.press('Escape');
 await expect(page.getByRole('button',{name:'About Donald Trump'})).toBeVisible();
 await page.getByRole('textbox',{name:'Outcome 1 is settled when'}).fill('An official statement announces the decision before the date.');
 await page.getByRole('textbox',{name:'Outcome 2 is settled when'}).fill('No official announcement is made before the date.');
 await page.getByRole('button',{name:'Check evidence'}).click();
 const plan=page.getByRole('status').filter({hasText:'Ready to run'});
 await expect(plan).toContainText('The model will read 2 saved sources');
 await expect(plan).toContainText('2 members');
 await expect(plan).toContainText("every member's frozen text");
 await expect(plan).not.toContainText('wmobj_');
 await page.screenshot({path:test.info().outputPath('predictions-composer.png')});

 // 3. Choose the model with the shared picker, then Predict and watch the real steps.
 const picker=page.getByRole('button',{name:'Model and reasoning picker'});
 await expect(picker).toContainText('Fixture model');
 await picker.click();
 await expect(page.getByRole('dialog',{name:'Predictions model'})).toContainText('Fixture model');
 await page.getByRole('button',{name:'Close picker'}).click();
 await page.getByRole('button',{name:'Predict',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Predicting…'})).toBeVisible();
 // The answer opens by itself when the run ends.
 await expect(page.getByRole('region',{name:'Forecast'})).toBeVisible({timeout:30_000});
 await expect(sections.getByRole('button',{name:/^Your predictions/})).toContainText('1',{timeout:5_000});
 await page.screenshot({path:test.info().outputPath('predictions-progress.png')});

 // 4. The prediction: outcome, cited evidence, critic, a recommendation; Accept records only a decision.
 const detail=page.locator('.predictions-detail');
 await expect(detail.getByText('Predicted')).toBeVisible();
 await expect(detail.getByRole('list',{name:'Answers'}).getByRole('listitem').first().locator('strong')).toHaveText('Yes');
 await expect(detail.locator('.predictions-cite').first()).toBeVisible();
 await expect(detail.getByText(/The model saw all 2 evidence items/)).toBeVisible();
 // The saved number is the average of three separate forecasts.
 await expect(detail.getByLabel("Model's stated probabilities")).toContainText('57%');
 await detail.getByText(/^What could be wrong with it/).click();
 await expect(detail.getByText('Say that the date can still move.')).toBeVisible();
 await expect(detail.getByText('Check a claim')).toBeVisible();
 await page.screenshot({path:test.info().outputPath('predictions-detail.png'),fullPage:true});
 await detail.getByRole('button',{name:'Accept'}).click();
 await expect(detail.locator('.predictions-recommendation .predictions-tag')).toHaveText('accepted');

 // 5. New evidence arrives: the prediction says so and Update runs a linked new version.
 expect((await request.post('/api/news/canonical/auto-project-batch',{data:{topic:'WORLD',articles:[article(3,'President Trump confirms the port policy announcement date','President Trump confirmed the date of the port policy announcement, the White House said.')]}})).ok()).toBe(true);
 expect((await request.post('/api/news/canonical/actors/repair',{data:{dryRun:false,limit:25}})).ok()).toBe(true);
 await sections.getByRole('button',{name:'Ask',exact:true}).click();
 await page.getByRole('button',{name:'1 needs attention'}).click();
 await expect(page.getByRole('region',{name:'Needs attention'})).toContainText('1 new evidence item since this forecast.');
 await expect(page.locator('.predictions-list-item').first()).toContainText('1 new');
 await page.locator('.predictions-list-item').first().click();
 await expect(page.locator('.predictions-banner')).toContainText('1 new evidence item since this prediction',{timeout:10_000});
 await page.getByRole('button',{name:'Update prediction'}).click();
 await expect(page.locator('.predictions-detail').getByRole('heading',{name:'Versions'})).toBeVisible({timeout:30_000});
 const latest=page.locator('.predictions-detail');
 await expect(latest.getByRole('heading',{name:'Versions'})).toBeVisible();
 await expect(latest.locator('.predictions-history li')).toHaveCount(2);
 await expect(latest.getByText(/The model saw all 3 evidence items/)).toBeVisible();
 await page.screenshot({path:test.info().outputPath('predictions-updated.png'),fullPage:true});
 await page.getByRole('button',{name:'All predictions'}).click();
 await expect(page.locator('.predictions-list-item').filter({hasText:'Updated'})).toHaveCount(1);
 await page.locator('.predictions-list-item').filter({hasNotText:'Updated'}).first().click();

 // 6. Record the outcome with a source found by search; both versions are scored.
 await latest.getByText('Record the outcome').click();
 await latest.getByRole('combobox',{name:'What happened'}).selectOption({label:'Yes'});
 await latest.getByRole('textbox',{name:'Find the settling source'}).fill('confirms the port policy');
 await latest.getByRole('listbox',{name:'Sources'}).getByRole('option').first().click();
 await latest.getByRole('button',{name:'Save outcome'}).click();
 await expect(latest.getByText('Resolved: Yes')).toBeVisible();
 await expect(latest.getByLabel("Model's stated probabilities")).toContainText('Brier');
 await page.getByRole('button',{name:'All predictions'}).click();
 await expect(page.locator('.predictions-list-item .is-right')).toHaveCount(2);
 await sections.getByRole('button',{name:'Track record'}).click();
 const record=page.getByRole('region',{name:'Track record'}).first();
 await expect(record).toContainText('Too few to judge yet');
 await expect(record).toContainText('100%');
 await page.screenshot({path:test.info().outputPath('predictions-track-record.png')});

 // 7. Predict from a record elsewhere: Unified Files opens Predictions with the subject chosen.
 await page.goto('/dashboard/files');
 await page.getByRole('button',{name:'People'}).click().catch(()=>{});
 const search=page.getByLabel('Search your library');
 await search.fill('Trump');await search.press('Enter');
 await page.locator('.unified-library-row').filter({hasText:'Donald Trump'}).first().click();
 await page.getByRole('complementary',{name:'Selected library record'}).getByRole('button',{name:'Predict',exact:true}).click();
 await expect(page.getByRole('button',{name:'About Donald Trump'})).toBeVisible({timeout:10_000});

 // 8. A number question: dividing values become declared ranges, and each range gets a probability.
 const composer=page.locator('.predictions-composer');
 await composer.getByRole('textbox',{name:'Question'}).fill('What share of coastal terminals will the review cover by the date below?');
 // The question asks for a share, so its answer is read as a number without a choice.
 await expect(composer.getByRole('button',{name:'The answer is: A number'})).toBeVisible();
 await composer.getByRole('textbox',{name:'What is measured'}).fill('The share of coastal terminals covered, in percent,');
 await composer.getByRole('textbox',{name:'Dividing values'}).fill('25, 75');
 await expect(composer.getByRole('list',{name:'Outcomes'}).locator('strong')).toHaveText(['Below 25','25 to under 75','75 or more']);
 await page.screenshot({path:test.info().outputPath('predictions-number-range.png')});
 await expect(composer.getByRole('button',{name:'Model and reasoning picker'})).toContainText('Fixture model');
 await composer.getByRole('button',{name:'Predict',exact:true}).click();
 await expect(page.getByRole('region',{name:'Forecast'})).toContainText('What share of coastal terminals',{timeout:30_000});
 const ranged=page.locator('.predictions-detail');
 await expect(ranged.getByLabel("Model's stated probabilities")).toContainText('Below 25');
 await expect(ranged.getByLabel("Model's stated probabilities")).toContainText('25 to under 75');

 // 9. To report: Report Studio opens with the prediction attached as context, waiting for the operator.
 await ranged.getByRole('button',{name:'To report'}).click();
 await expect(page.getByText('From Unified Memory',{exact:true}).first()).toBeVisible({timeout:15_000});await expect(page.getByText(/Read the attached text/).first()).toBeVisible();
 await page.screenshot({path:test.info().outputPath('predictions-to-report.png')});

 // 6. All four records are canonical Memory records (catalog, exact source IDs).
 const objects=(await(await request.get('/api/world-memory/objects?'+new URLSearchParams({limit:'200',includeTotal:'0'}))).json()).objects as any[];
 for(const subtype of ['prediction','recommendation','decision','outcome'])expect(objects.some(object=>object.subtype===subtype),subtype).toBe(true);
 expect(external,'no external host was contacted').toEqual([]);
});
