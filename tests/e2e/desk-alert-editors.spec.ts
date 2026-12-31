import { expect, test, type Route } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAlertEngine } from '../../src/features/alerts/server/alertEngine';
import type { MarketRule } from '../../src/features/stock-desk/server/market/marketRules';
import type { SportsAlertDraft } from '../../src/features/alerts/shared/alertTypes';

// UI fixture uses the real rule validation and local state. No live market/sports calls.
test('stock and sports rule editors save their own criteria and keep scoped competition identity', async ({page},info)=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'desk-alert-editor-'));
  const engine=createAlertEngine({file:path.join(directory,'alerts.json')});
  const team=engine.putSportsRule(null,{name:'Fixture Hawks results',endpoint:'basketball/nba',teamId:'18',teamLabel:'Fixture Hawks',condition:'final',enabled:true,importance:'digest',notifyAt:'digest'});
  const id='mr_00000000-0000-4000-a000-000000000018',running:MarketRule[]=[];
  let stockBody:Record<string,unknown>|undefined,sportsBody:SportsAlertDraft|undefined;
  const reply=(route:Route,body:unknown)=>route.fulfill({json:body});
  const screenshots=process.env.GE_SIGNALS_SCREENSHOTS||info.outputDir;
  fs.mkdirSync(screenshots,{recursive:true});
  await page.route('**/api/alerts**',async route=>{
    const {pathname}=new URL(route.request().url()),method=route.request().method();
    if(pathname==='/api/alerts'&&method==='GET')return reply(route,engine.snapshot());
    if(pathname==='/api/alerts/quality')return reply(route,engine.quality(7));
    if(pathname==='/api/alerts/events')return route.fulfill({status:204,body:''});
    if(pathname==='/api/alerts/preview/stories')return reply(route,{from:new Date().toISOString(),stories:[]});
    if(pathname==='/api/alerts/sports-rules'&&method==='POST'){
      sportsBody=route.request().postDataJSON();return reply(route,{sportsRule:engine.putSportsRule(null,sportsBody!),...engine.snapshot()});
    }
    if(pathname.startsWith('/api/alerts/sports-rules/')&&method==='PUT'){
      sportsBody=route.request().postDataJSON();return reply(route,{sportsRule:engine.putSportsRule(pathname.split('/').at(-1)!,sportsBody!),...engine.snapshot()});
    }
    return route.fulfill({status:404,json:{error:'Outside fixture'}});
  });
  await page.route('**/api/market/rules**',async route=>{
    const {pathname}=new URL(route.request().url()),method=route.request().method();
    if(pathname==='/api/market/rules'&&method==='GET')return reply(route,{rules:running,limit:200,forms:['8-K','10-Q']});
    if(pathname==='/api/market/rules'&&method==='POST'){
      const body=route.request().postDataJSON();stockBody=body;
      const {kind,symbol,alertPreference,...params}=body,at=new Date().toISOString();
      engine.putMarketPreference(id,alertPreference);const rule:MarketRule={id,kind,symbol,version:1,params,enabled:true,origin:'operator',createdAt:at,activeSince:at,updatedAt:at,state:{}};
      running.unshift(rule);return reply(route,{rule});
    }
    return route.fulfill({status:404,json:{error:'Outside fixture'}});
  });
  try {
    await page.setViewportSize({width:1440,height:900});await page.goto('/dashboard/alerts');
    const alerts=page.locator('.alerts-host');await alerts.getByRole('button',{name:/^Rules/}).click();
    await alerts.getByRole('button',{name:/Stock Desk condition/}).click();
    let stock=alerts.getByRole('region',{name:'New stock alert'});
    await stock.getByLabel('Stock symbol').fill('NVDA');await stock.getByLabel('Condition').selectOption('quote');
    await stock.getByLabel('Figure').selectOption('price');await stock.getByLabel('Direction').selectOption('above');await stock.getByLabel('Level').fill('155');
    await stock.getByLabel('Alert priority').selectOption('interrupt');await stock.getByLabel('Notify me').selectOption('off');
    await stock.evaluate(element=>{element.closest('.alerts-scroll')?.scrollTo({top:0});});
    await page.screenshot({path:path.join(screenshots,'desk-alert-stock-editor.png')});
    await stock.getByRole('button',{name:'Save rule'}).click();
    await expect.poll(()=>stockBody).toMatchObject({kind:'quote',symbol:'NVDA',metric:'price',comparator:'above',value:155,alertPreference:{importance:'interrupt',notifyAt:'off'}});
    stock=alerts.getByRole('region',{name:'NVDA alert settings'});await expect(stock.getByLabel('Level')).toHaveValue('155');
    await alerts.getByRole('button',{name:/Sports Desk condition/}).click();
    const sports=alerts.getByRole('region',{name:'Sports alert'});
    await expect(sports.getByLabel('Competition').locator('option:checked')).toHaveText('NBA');
    await sports.getByLabel('Competition').selectOption('soccer/eng.1');await sports.getByLabel('Sports condition').selectOption('score');await sports.getByLabel('Score threshold').fill('4');
    await expect(sports.getByLabel('League endpoint')).not.toBeVisible();await expect(sports.getByText('Watch All games')).toBeVisible();
    await sports.evaluate(element=>{element.closest('.alerts-scroll')?.scrollTo({top:0});});
    await page.screenshot({path:path.join(screenshots,'desk-alert-sports-editor.png')});
    await sports.getByRole('button',{name:'Save rule'}).click();
    await expect.poll(()=>sportsBody).toMatchObject({name:'Premier League · Score level',endpoint:'soccer/eng.1',condition:'score',threshold:4});
    await alerts.getByRole('button',{name:team.name,exact:true}).click();await expect(sports.getByText('Watch Fixture Hawks')).toBeVisible();
    await page.screenshot({path:path.join(screenshots,'desk-alert-sports-scoped.png')});
    await sports.getByLabel('Competition').selectOption('baseball/mlb');await expect(sports.getByText('Watch All games')).toBeVisible();
    await sports.getByRole('button',{name:'Save changes'}).click();
    await expect.poll(()=>engine.sportsRules().find(rule=>rule.id===team.id)).toMatchObject({endpoint:'baseball/mlb'});
    const saved=engine.sportsRules().find(rule=>rule.id===team.id);expect(saved?.teamId).toBeUndefined();expect(saved?.teamLabel).toBeUndefined();
  } finally {engine.flushNow();fs.rmSync(directory,{recursive:true,force:true});}
});
