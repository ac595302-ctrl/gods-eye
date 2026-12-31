import {test,expect,type Page} from '@playwright/test';

// Follow a company (SYNTHETIC FIXTURES, isolated fixture server, no model or provider call): Follow on the record,
// a newly linked event shows as new on the record and in Needs attention, Mark as seen clears both, Unfollow keeps
// the record. The follow lives in Unified Memory, so it is the same in every host that shows the record.
const post=async(page:Page,url:string,data:unknown)=>{const response=await page.request.post(url,{data});expect(response.ok(),await response.text()).toBeTruthy();return response.json();};

test('following a company shows what is new since the last look, in the record and in Needs attention',async({page},info)=>{
 test.setTimeout(120_000);await page.setViewportSize({width:1400,height:950});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/dashboard/files');
 const stamp=Date.now().toString(36);
 const company=(await post(page,'/api/world-memory/objects',{kind:'entity',subtype:'organization',displayLabel:`Follow Harbour Co. ${stamp}`,sensitivity:'internal'})).object;
 const claim=(await post(page,'/api/world-memory/objects',{kind:'claim',subtype:'reader_relation_claim',displayLabel:`Follow Harbour owns a pier ${stamp}`,metadata:{reviewRequired:true},sensitivity:'internal'})).object;
 await post(page,'/api/world-memory/relations',{sourceObjectId:claim.id,targetObjectId:company.id,relationType:'mentions',metadata:{basis:'source_supported_model_mention',modelRoute:'fixture'}});
 await page.reload();
 await page.getByText('Needs attention',{exact:true}).first().click();
 const list=page.getByRole('region',{name:'Needs attention'});
 await list.getByRole('listitem',{name:claim.displayLabel}).getByRole('button',{name:'Review'}).click({timeout:30_000});
 const record=page.getByRole('complementary',{name:'Selected library record'});
 await record.getByRole('button',{name:new RegExp(company.displayLabel.replace(/\./g,'\\.'))}).first().click();

 // Follow: nothing is new right after following.
 const follow=record.getByRole('region',{name:`Follow ${company.displayLabel}`});
 const toggle=follow.getByRole('button',{name:'Follow',exact:true});
 await expect(toggle).toHaveAttribute('aria-pressed','false',{timeout:20_000});
 await toggle.click();
 await expect(follow.getByRole('button',{name:'Following',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(follow).toContainText('Nothing new since');

 // A new event linked to the company is new on the record and in Needs attention.
 const event=(await post(page,'/api/world-memory/objects',{kind:'event',subtype:'reader_reported_event',displayLabel:`Follow Harbour recall ${stamp}`,metadata:{reportedTime:'2026-12-04'},sensitivity:'internal'})).object;
 await post(page,'/api/world-memory/relations',{sourceObjectId:event.id,targetObjectId:company.id,relationType:'participates_in',metadata:{basis:'source_supported_model_event',modelRoute:'fixture'}});
 await page.evaluate(()=>window.dispatchEvent(new Event('world-memory:invalidated')));
 await expect(follow).toContainText('1 new linked record',{timeout:20_000});
 const fresh=follow.getByRole('list',{name:`New on ${company.displayLabel} since you last looked`});
 await expect(fresh.getByRole('button',{name:event.displayLabel})).toBeVisible();
 await expect(fresh).toContainText('participates in');
 const item=list.getByRole('listitem',{name:company.displayLabel});
 await expect(item).toContainText('New since you last looked at this record you follow.',{timeout:30_000});
 await page.screenshot({path:info.outputPath('synthetic-record-follow-new.png')});

 // Mark as seen clears the record's list and the attention item.
 await follow.getByRole('button',{name:'Mark as seen'}).click();
 await expect(follow).toContainText('Nothing new since',{timeout:20_000});
 await expect(list.getByRole('listitem',{name:company.displayLabel})).toHaveCount(0,{timeout:30_000});

 // Unfollow removes only the follow.
 await follow.getByRole('button',{name:'Following',exact:true}).click();
 await expect(follow.getByRole('button',{name:'Follow',exact:true})).toHaveAttribute('aria-pressed','false');
 const state=await (await page.request.get(`/api/world-memory/records/${company.id}/follow`)).json();
 expect(state).toEqual({following:false});
 expect((await page.request.get(`/api/world-memory/records/${company.id}/dossier`)).ok()).toBeTruthy();
 expect(errors).toEqual([]);
});
