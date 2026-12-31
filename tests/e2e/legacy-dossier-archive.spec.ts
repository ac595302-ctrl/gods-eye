import {readFile} from 'node:fs/promises';
import {test,expect} from '@playwright/test';

test('an earlier report needs an explicit private save and a current receipt',async({page},info)=>{
  const path='/api/world-memory/legacy-dossier/archive';
  const writes:string[]=[],errors:string[]=[];
  let refused=true,gate:Promise<void>|undefined;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(!['localhost','127.0.0.1'].includes(url.hostname))return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname===path){
      const {packet,archive}=request.postDataJSON();
      expect(Object.keys(JSON.parse(archive.body))).toEqual(['profile','timeline','network']);
      expect(JSON.stringify(packet)).not.toContain('Orchid');
      writes.push(packet.id);
      if(refused)return route.fulfill({status:403,json:{error:'Private archive permission was withdrawn.'}});
      if(gate){
        const response=await route.fetch();
        await gate;
        return route.fulfill({response});
      }
      return route.continue();
    }
    if(request.postData()?.includes('Orchid'))writes.push('wrong destination');
    if(url.pathname.endsWith('/research/conversations'))return route.fulfill({json:{projects:[],conversations:[]}});
    return route.fulfill({status:503,json:{error:'Outside isolated Dossier fixture'}});
  });
  await page.addInitScript(()=>{
    const sessions=['Orchid One','Orchid Two'].map((name,index)=>({
      title:name,targetName:name,id:'archive-test-'+index,createdAt:10,updatedAt:20,prompt:'',selectedFileIds:[],status:'generated',
      dossierData:{
        profile:{name,aliases:[],roles:['Synthetic example'],location:'Unknown',confidenceScore:120,
          narrativeSummary:'Synthetic report retained in this browser.',archetype:'Unknown',riskTolerance:'Unknown',
          dominantTraits:[],demographics:{age:'Unknown',gender:'Unknown',ethnicity:'Unknown',nationality:'Unknown'}},
        timeline:[],network:[],evidence:[{fact:'Not part of the private archive',sources:[]}],
        financialForensics:{estimatedIncome:'Unknown',assets:[]},digitalFootprint:{platforms:[],vulnerabilities:[]},
        neuralInference:{coreMotivations:'Unknown',predictedFutureVectors:'Unknown',shadowConnections:'Unknown'},
      },
    }));
    localStorage.setItem('dossier-builder-store',JSON.stringify({version:2,state:{sessions,activeSessionId:sessions[0].id}}));
  });
  await page.goto('/dashboard/dossier');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  const open=async(name:string)=>{
    const reports=button('Reports');
    if(await reports.getAttribute('aria-expanded')!=='true')await reports.click();
    await page.getByRole('complementary',{name:'Report library'}).getByRole('button',{name}).click();
    await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
    if(await reports.getAttribute('aria-expanded')==='true')await reports.click();
  };
  await open('Orchid One');
  const save=button('Save private archive');
  await expect(save).toBeEnabled();
  await expect(page.getByText('Verified',{exact:true})).toHaveCount(0);
  await expect(page.getByText('120%',{exact:true})).toHaveCount(0);
  expect(writes).toEqual([]);
  await save.click();
  await expect(page.getByText(/Private archive permission was withdrawn/)).toBeVisible();
  await page.screenshot({path:info.outputPath('denied.jpg')});
  refused=false;
  await button('Retry archive save').click();
  const confirmation=page.getByText(/Private archive confirmed until/);
  await expect(confirmation).toBeVisible();
  const first=await confirmation.textContent();
  expect(writes).toHaveLength(2);
  expect(writes[0]).toBe(writes[1]);
  await page.screenshot({path:info.outputPath('confirmed.jpg')});
  const invalidate=(id:string)=>page.evaluate(sourceId=>window.dispatchEvent(new CustomEvent('world-memory:invalidated',{
    detail:{type:'invalidated',version:1,at:Date.now(),scope:'sources',sourceIds:[sourceId]},
  })),id);
  await invalidate('unrelated');
  await expect(confirmation).toBeVisible();
  await invalidate(writes[0]);
  await expect(confirmation).toHaveCount(0);
  await save.click();
  await expect(confirmation).toHaveText(first!);
  await open('Orchid Two');
  await expect(confirmation).toHaveCount(0);
  const freeze=async(frozen:boolean)=>page.evaluate(async value=>{
    const location='/src/store/useEntityStore.ts';
    (await import(location)).useEntityStore.getState().setFrozen(value);
  },frozen);
  await freeze(true);
  await expect(save).toBeDisabled();
  await expect(button('Review entity')).toBeDisabled();
  await freeze(false);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(confirmation).toBeVisible();
  expect(writes).toHaveLength(4);
  expect(writes[3]).not.toBe(writes[0]);
  const download=page.waitForEvent('download');
  await button('Export JSON').click();
  const original=JSON.parse(await readFile(await (await download).path(),'utf8'));
  expect(original.profile.name).toBe('Orchid Two');
  expect(original.evidence[0].fact).toBe('Not part of the private archive');

  await page.evaluate(()=>{
    const observer=new MutationObserver(()=>{
      const heading=document.querySelector('#print-dossier-container h1');
      if(heading){
        document.body.dataset.exportedReport=heading.textContent||'';
        observer.disconnect();
      }
    });
    observer.observe(document.body,{childList:true,subtree:true});
  });
  const pdf=page.waitForEvent('download',{timeout:12000});
  await button('Export PDF').click();
  const exported=await pdf;
  expect(exported.suggestedFilename()).toBe('dossier_Orchid_Two.pdf');
  expect((await readFile(await exported.path())).subarray(0,5).toString()).toBe('%PDF-');
  expect(await page.evaluate(()=>document.body.dataset.exportedReport)).toBe('Orchid Two');

  // A delayed success must not revive a confirmation after the owner is frozen.
  let release!:()=>void;
  gate=new Promise(done=>{release=done;});
  await button('Reconfirm archive').click();
  await expect.poll(()=>writes.length).toBe(5);
  await freeze(true);
  await expect(save).toBeDisabled();
  release();
  await freeze(false);
  await expect(save).toBeEnabled();
  await page.setViewportSize({width:720,height:660});
  await page.evaluate(()=>document.documentElement.classList.add('theme-dark'));
  await expect(confirmation).toHaveCount(0);
  await expect(button('Review entity')).toBeInViewport();
  await page.screenshot({path:info.outputPath('compact.jpg'),animations:'disabled'});
  await button('Review entity').click();
  await page.getByTestId('add-entity-mode-manual').click();
  await expect(page.getByTestId('add-entity-manual-name')).toHaveValue('');
  expect(writes).toHaveLength(5);
  expect(errors).toEqual([]);
});
