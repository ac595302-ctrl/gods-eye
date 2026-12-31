import { test, expect, type Page } from '@playwright/test';
// Other specs on the same test server add relations too: page through the store (bounded) for this test's own one.
async function findRelation(page: Page, match: (row: any) => boolean) {
    for (let offset = 0; offset < 2000; offset += 200) {
        const rows = (await (await page.request.get(`/api/world-memory/relations?limit=200&offset=${offset}`)).json()).relations as any[];
        const found = rows.find(match);
        if (found || rows.length < 200) return found;
    }
    return undefined;
}

test('review a real retained source mention through the catalog and open the shared entity neighborhood', async ({ page }, info) => {
    await page.setViewportSize({ width: 1160, height: 850 });
    const mutate = async (url: string, data: unknown) => { const response = await page.request.post(url, { data }); expect(response.ok(), await response.text()).toBeTruthy(); return response.json(); };
    const actor = await mutate('/api/world-memory/objects', { canonicalKey: 'fixture:e2e-trump', kind: 'entity', subtype: 'person', displayLabel: 'Donald Trump', sensitivity: 'public' });
    const observation = await mutate('/api/news/canonical/observations', { provider: 'rss', producerId: 'actor-e2e-fixture', url: 'https://example.com/actor-e2e-source', title: 'Trump speaks at a local synthetic meeting', summary: 'This synthetic occurrence requires an explicit identity choice.', publisher: 'Synthetic Fixture', topic: 'WORLD' });
    const projectionId = observation.projection.id;
    await mutate(`/api/news/canonical/projections/${projectionId}/review`, { decision: 'approve', reason: 'Synthetic source qualification.' });
    await mutate(`/api/news/canonical/projections/${projectionId}/promote`, { reason: 'Test the actual reviewed source path.' });
    await page.goto('/tests/e2e/fixtures/news-actor-review.html');
    await page.getByRole('button',{name:'People & organizations',exact:true}).click();await page.getByText('Names to check',{exact:true}).click();
    const panel = page.getByRole('region', { name: 'News identity repair' });
    // The panel lists eight mentions a page, and other specs on the same test server leave their own: find this one.
    await panel.getByRole('textbox', { name: 'Search recorded News mentions', exact: true }).fill('Trump speaks at a local synthetic meeting');
    await expect(panel).toContainText('Trump speaks at a local synthetic meeting');
    await panel.getByRole('button', { name: 'Preview repair', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('Preview:');
    // Parallel specs seed the same fixture server, so act on this test's own source row.
    const row = panel.locator('div.rounded-xl').filter({ hasText: 'Trump speaks at a local synthetic meeting' });
    await row.getByRole('button', { name: 'Read source', exact: true }).click();
    await expect(page.getByTestId('opened-source')).toContainText('https://example.com/actor-e2e-source');
    await row.getByRole('button', { name: 'Review “Trump”', exact: true }).first().click();
    await expect(panel.getByRole('form',{name:'Review selected source mention'})).toBeVisible();
    await expect(panel.getByRole('textbox',{name:'Find canonical actor',exact:true})).toBeFocused();
    await expect(panel.getByRole('button',{name:'Link this mention',exact:true})).toBeInViewport({ratio:1});
    await expect(panel.getByRole('button',{name:'Review “Trump”',exact:true})).toHaveCount(0);
    await panel.getByRole('textbox', { name: 'Find canonical actor', exact: true }).fill('Donald');
    // The curated person list has its own Donald Trump (Q22686); this test links the mention to its own fixture record.
    const fixtureActor = panel.getByRole('radio', { name: 'Donald Trump person', exact: true });
    await expect(fixtureActor).toHaveCount(1);
    await fixtureActor.check();
    await panel.getByRole('textbox', { name: 'Mention review reason', exact: true }).fill('Synthetic source identifies the existing canonical person; reviewed explicitly.');
    await page.screenshot({ path: info.outputPath('news-actor-review-wide.png') });
    await page.setViewportSize({ width: 430, height: 850 });
    await expect(panel).toBeVisible();
    expect(await page.getByTestId('canonical-library').locator(':scope>header').evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
    const geometry = await panel.evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 1);
    await panel.getByRole('textbox',{name:'Mention review reason',exact:true}).scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('news-actor-review-narrow.png')});
    await panel.getByRole('button', { name: 'Link this mention', exact: true }).click();
    await expect(panel).not.toContainText('Trump speaks at a local synthetic meeting');
    // The curated person list has its own Donald Trump with the same name. Both rank as entity-name matches and are then
    // ordered by their last change, so the check is that the linked person is found as such a match, not its place.
    const discovered=await mutate('/api/world-memory/discovery',{query:'Trump'});expect(discovered.records.find((record:any)=>record.id===actor.object.id)?.basis).toBe('entity name or alias');
    const graph=await mutate('/api/world-memory/graph-v2',{objectIds:[actor.object.id],limit:25,policyProfile:'investigative',provenance:{app:'global-feed'}});expect([...graph.graph.seedNodes,...graph.graph.contextNodes].some((node:any)=>node.id===actor.object.id||node.metadata?.canonicalObjectId===actor.object.id)).toBe(true);expect(graph.graph.edges.length).toBeGreaterThan(0);
    const queue = await (await page.request.get('/api/news/canonical/actors/review')).json();
    expect(queue.records.some((record: any) => record.projectionId === projectionId)).toBe(false);
    await panel.getByRole('checkbox',{name:'Include linked and excluded mentions'}).check();
    await panel.getByRole('textbox',{name:'Search recorded News mentions'}).fill('Trump');
    await expect(panel).toContainText('Trump speaks at a local synthetic meeting');
    expect(await findRelation(page, (row: any) => row.targetObjectId === actor.object.id && row.relationType === 'mentions')).toBeTruthy();
});

test('a reviewed split keeps a later profile and reassigns a selected relationship through the actual catalog',async({page},info)=>{
 const mutate=async(url:string,data:unknown)=>{const response=await page.request.post(url,{data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();};
 const a=(await mutate('/api/world-memory/objects',{canonicalKey:'fixture:split-ui-a',kind:'entity',subtype:'person',displayLabel:'Alice Mercer',sensitivity:'public'})).object;
 const b=(await mutate('/api/world-memory/objects',{canonicalKey:'fixture:split-ui-b',kind:'entity',subtype:'person',displayLabel:'A. Mercer',sensitivity:'public'})).object;
 const event=(await mutate('/api/world-memory/objects',{canonicalKey:'fixture:split-ui-event',kind:'event',displayLabel:'Synthetic source meeting',sensitivity:'public'})).object;
 const relation=(await mutate('/api/world-memory/relations',{sourceObjectId:b.id,targetObjectId:event.id,relationType:'participates_in',description:'Synthetic retained association for identity correction.',evidence:[{text:'A separately reviewed synthetic meeting.'}]})).relation;
 const merged=await mutate(`/api/world-memory/objects/${a.id}/merge`,{secondaryObjectId:b.id,reason:'Synthetic duplicate candidate.'});
 await mutate('/api/world-memory/objects',{id:a.id,kind:'entity',subtype:'person',displayLabel:'Alice Mercer',description:'Later profile details remain after the selected correction.',sensitivity:'public'});
 await page.setViewportSize({width:1120,height:850});await page.goto('/tests/e2e/fixtures/news-actor-review.html');
 await page.getByRole('button',{name:'People & organizations',exact:true}).click();await page.getByText('Past corrections',{exact:true}).click();await page.getByText('Recent merge history',{exact:true}).click();
 // Other specs on the same test server keep merges too: act on this test's own merge row.
 await page.locator('div:has(> span > strong)').filter({hasText:'A. Mercer'}).getByRole('button',{name:'Review split',exact:true}).click();
 const panel=page.getByRole('region',{name:'Review identity split'});await expect(panel).toContainText('A. Mercer');
 await panel.getByRole('checkbox').check();await panel.getByRole('textbox',{name:'Identity split reason'}).fill('Reviewed namesake correction; only the selected meeting link belongs to the restored identity.');
 await panel.getByRole('button',{name:'Restore selected identity'}).scrollIntoViewIfNeeded();await page.screenshot({path:info.outputPath('reviewed-identity-split-wide.png')});
 await page.setViewportSize({width:430,height:850});await panel.getByRole('textbox',{name:'Identity split reason'}).scrollIntoViewIfNeeded();const geometry=await panel.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth}));expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1);await page.screenshot({path:info.outputPath('reviewed-identity-split-narrow.png')});
 // The split refuses when Memory changed after its preview; other specs write to this test server at the same time.
 // As the panel says, refresh the preview and review again (bounded).
 const stale=panel.getByText('Memory changed after the split preview. Refresh and review again.');
 for(let attempt=0;;attempt++){
  await panel.getByRole('button',{name:'Restore selected identity'}).click();
  await expect(panel.getByText(/Identity restored|Memory changed after the split preview/).first()).toBeVisible({timeout:15_000});
  if(!await stale.isVisible())break;
  expect(attempt).toBeLessThan(4);
  await panel.getByRole('button',{name:'Refresh preview'}).click();await expect(stale).toHaveCount(0);
  await panel.getByRole('checkbox').check();
  await panel.getByRole('textbox',{name:'Identity split reason'}).fill('Reviewed namesake correction; only the selected meeting link belongs to the restored identity.');
 }
 await expect(panel.getByRole('status')).toContainText('Identity restored');
 const restored=await (await page.request.get(`/api/world-memory/objects/by-ids?ids=${b.id}`)).json();expect(restored.objects[0].id).toBe(b.id);
 const survivor=await (await page.request.get(`/api/world-memory/objects/by-ids?ids=${a.id}`)).json();expect(survivor.objects[0].description).toBe('Later profile details remain after the selected correction.');
 expect((await findRelation(page,(row:any)=>row.id===relation.id))?.sourceObjectId).toBe(b.id);
 expect((await (await page.request.get('/api/world-memory/identity/merge-corrections')).json()).merges.find((row:any)=>row.id===merged.report.mergeId).correctionType).toBe('reviewed_selective_split');
});

test('an unlisted full name becomes a reviewed person and later reporting reuses its identity',async({page},info)=>{
 const post=async(url:string,data:unknown)=>{const response=await page.request.post(url,{data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();};
 const publish=async(url:string,title:string)=>{const observed=await post('/api/news/canonical/observations',{provider:'rss',producerId:'person-review-ui-fixture',url,title,summary:title,publisher:'Synthetic Fixture',topic:'WORLD'});await post(`/api/news/canonical/projections/${observed.projection.id}/review`,{decision:'approve',reason:'Synthetic publication.'});await post(`/api/news/canonical/projections/${observed.projection.id}/promote`,{});return observed;};
 await publish('https://example.com/unlisted-person-ui','Nadia Vale explains a research finding');
 await page.setViewportSize({width:1160,height:900});await page.goto('/tests/e2e/fixtures/news-actor-review.html');await page.getByRole('button',{name:'People & organizations',exact:true}).click();await page.getByText('Names to check',{exact:true}).click();
 const panel=page.getByRole('region',{name:'News identity repair'});await panel.getByRole('textbox',{name:'Search recorded News mentions'}).fill('Nadia Vale');await panel.getByRole('button',{name:'Review “Nadia Vale”',exact:true}).first().click();
 await panel.getByRole('textbox',{name:'Mention review reason'}).fill('Confirmed the researcher’s full name in this retained source.');await panel.getByRole('checkbox',{name:'Also approve this full name for future reporting.'}).check();
 await panel.getByRole('button',{name:'Create person from this mention'}).click();await expect(panel.getByRole('button',{name:'Create person from this mention'})).toHaveCount(0);
 const records=await (await page.request.get('/api/world-memory/objects?query=Nadia%20Vale&limit=30')).json();const person=records.objects.find((o:any)=>o.kind==='entity'&&o.subtype==='person'&&o.displayLabel==='Nadia Vale');expect(person).toBeTruthy();
 const next=await publish('https://example.com/unlisted-person-ui-two','Nadia Vale presents another finding');const projection=await (await page.request.get('/api/news/canonical/actors/review?includeResolved=true&query=Nadia')).json();expect(projection.records.find((r:any)=>r.projectionId===next.projection.id).mentions.some((m:any)=>m.status==='resolved')).toBeTruthy();
 await page.reload();await page.getByRole('button',{name:'People & organizations',exact:true}).click();await page.getByText('Names to check',{exact:true}).click();await panel.getByRole('checkbox',{name:'Include linked and excluded mentions'}).check();await panel.getByRole('textbox',{name:'Search recorded News mentions'}).fill('Nadia Vale');await expect(panel).toContainText('Nadia Vale presents another finding');await page.screenshot({path:info.outputPath('synthetic-reviewed-person-continuity.png')});
});
