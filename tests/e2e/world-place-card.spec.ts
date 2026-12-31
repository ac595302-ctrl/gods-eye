import {expect,test,type Page,type Route} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';

/** Browser fixture for the World Map place card. The place records and views are built by the real writers and reads
 * on an isolated store (helpers/worldPlaceCardBody.ts); the photos are the real Wikimedia Commons files when
 * PLACE_PHOTOS names a JSON map of local copies (labelled as such in the screenshots' folder), else a drawn stand-in.
 * No provider, no model; nothing reaches another host. Selecting Houston in map search opens its card with the photo,
 * figures and every kept field; its breadcrumb opens Texas in the same card, and a county with no photo says so. */
const shots=process.env.PLACE_SHOTS||'test-results/world-place-card';
const body=JSON.parse(execFileSync('npx',['tsx','tests/e2e/helpers/worldPlaceCardBody.ts'],{encoding:'utf8',maxBuffer:16_000_000}));
const photos:Record<string,{path:string;meta:any}>=process.env.PLACE_PHOTOS?JSON.parse(fs.readFileSync(process.env.PLACE_PHOTOS,'utf8')):{};
const standIn=(label:string)=>`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="274"><rect width="1920" height="274" fill="#20364a"/>${Array.from({length:24},(_,i)=>`<rect x="${600+i*30}" y="${80+(i*37)%120}" width="24" height="${194-(i*37)%120}" fill="#8ea6ba"/>`).join('')}<text x="40" y="60" fill="#cfe2ee" font-size="28">Stand-in for ${label}</text></svg>`;

async function serve(page:Page){
 const byId=new Map<string,any>(Object.entries(body.ids as Record<string,string>).map(([name,id])=>[id,body.views[name]]));
 const files=new Map<string,string>();
 await page.route('**/*',async(route:Route)=>{
  const url=new URL(route.request().url());
  if(url.origin!==new URL(page.url()||'http://127.0.0.1').origin&&!/^(127\.0\.0\.1|localhost)$/.test(url.hostname))return route.abort();
  const p=url.pathname;
  if(p==='/api/config/client-env.json')return route.fulfill({json:{GOOGLE_MAPS_API_KEY:'world-map-e2e-not-a-real-key'}});
  if(p==='/api/world-memory/search')return route.fulfill({json:{query:'',hits:[],lanes:{keyword:'skipped',meaning:'used'},graphRevision:1,policyProfile:'legacy-compatible'}});
  if(p==='/api/world-memory/objects/by-ids')return route.fulfill({json:{objects:[],graphRevision:1}});
  if(p==='/api/world-memory/objects'){
   const query=(url.searchParams.get('query')||'').toLowerCase();
   const objects=[body.houstonObject,body.texasObject].filter(object=>object.displayLabel.toLowerCase().includes(query));
   return route.fulfill({json:{objects,total:objects.length,hasMore:false,relations:[],relationsHasMore:false,graphRevision:1,policyProfile:'legacy-compatible'}});
  }
  if(p==='/api/geo/search')return route.fulfill({json:{results:[]}});
  const record=/^\/api\/world-map\/places\/record\/(.+)$/.exec(p);
  if(record){const view=byId.get(decodeURIComponent(record[1]));return view?route.fulfill({json:view}):route.fulfill({status:404,json:{error:'not in Memory'}});}
  const picture=/^\/api\/world-map\/places\/picture\/(.+)$/.exec(p);
  if(picture){
   const view=byId.get(decodeURIComponent(picture[1]));
   if(!view?.picture)return route.fulfill({json:{state:'none',reason:'This place has no Wikidata item.'}});
   const real=photos[view.picture.file],key=String(files.size).padStart(20,'0');
   files.set(key,view.picture.file);
   const meta=real?.meta||{width:1920,height:274,artist:'Fixture',licence:'Stand-in',licenceUrl:null,pageUrl:null,attributionRequired:false};
   return route.fulfill({json:{state:'ready',src:`/api/world-map/places/picture-file/${key}`,width:meta.width,height:meta.height,property:view.picture.property,collage:Boolean(view.picture.collage),file:view.picture.file,
    credit:{artist:meta.artist,licence:meta.licence,licenceUrl:meta.licenceUrl,pageUrl:meta.pageUrl,attributionRequired:meta.attributionRequired}}});
  }
  const file=/^\/api\/world-map\/places\/picture-file\/(\d{20})$/.exec(p);
  if(file){const name=files.get(file[1])!,real=photos[name];return real?route.fulfill({contentType:real.meta.mime,body:fs.readFileSync(real.path)}):route.fulfill({contentType:'image/svg+xml',body:standIn(name)});}
  // A place with no photo shows its ground: synthetic hills and a coast (not real elevation), a border and three towns.
  if(p==='/api/world-map/terrain'){
   const [west,south,east,north]=String(url.searchParams.get('bbox')).split(',').map(Number),columns=Math.min(256,Number(url.searchParams.get('columns'))||128);
   const rows=Math.max(8,Math.min(256,Math.round(columns*(north-south)/((east-west)*Math.cos((north+south)/2*Math.PI/180)))));
   const metres=new Int16Array(columns*rows);
   for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){const x=column/columns,y=row/rows;
    metres[row*columns+column]=Math.round(x+y>1.45?-40-200*(x+y-1.45):30+260*Math.sin(x*9)*Math.cos(y*6)**2+180*Math.exp(-((x-.3)**2+(y-.35)**2)*30)+90*Math.sin(x*41+y*23));}
   return route.fulfill({json:{west,south,east,north,columns,rows,zoom:9,tiles:4,missingTiles:0,min:-200,max:700,encoding:'int16le-metres',missing:-32768,metres:Buffer.from(metres.buffer).toString('base64'),attribution:'Synthetic fixture ground'}});
  }
  if(p==='/api/world-map/layers/outlines'){
   const [west,south,east,north]=String(url.searchParams.get('bbox')).split(',').map(Number),level=url.searchParams.get('level');
   const ring=[west,south+(north-south)*.8,west+(east-west)*.45,south+(north-south)*.62,west+(east-west)*.7,north];
   return route.fulfill({json:{level,features:level==='region'?[{id:'fixture-line',name:'Fixture County',rings:{country:ring,continent:ring,globe:ring}}]:[]}});
  }
  if(p==='/api/world-map/layers/points/towns'){
   const [west,south,east,north]=String(url.searchParams.get('bbox')).split(',').map(Number),at=(x:number,y:number)=>({lng:west+(east-west)*x,lat:north-(north-south)*y});
   return route.fulfill({json:{rows:[{id:'t1',label:'Fixture Bay',...at(.7,.3),size:90000},{id:'t2',label:'Fixture Ridge',...at(.22,.25),size:40000},{id:'t3',label:'Fixture Plains',...at(.33,.52),size:20000}]}});
  }
  if(p.startsWith('/api/'))return route.fulfill({status:503,json:{error:'Outside the place card fixture'}});
  return route.continue();
 });
}

test('a place opens its card: photo, figures and every kept field; parents and children open in the same card',async({page})=>{
 test.setTimeout(180_000);
 expect(body.pass.status).toBe('kept');
 await serve(page);
 await page.setViewportSize({width:1600,height:1000});
 await page.goto('/dashboard/world-map');
 const search=page.getByRole('combobox',{name:''});
 await expect(search).toBeVisible({timeout:60_000});
 await search.fill('Houston');
 const option=page.locator('#world-map-search-suggestions').getByRole('option',{name:/Houston/});
 await expect(option.first()).toBeVisible({timeout:20_000});
 // A click previews the row; its main action places it on the map (as the search spec does).
 await option.first().click();
 const started=Date.now();
 await page.getByRole('button',{name:'Place on map',exact:true}).click();
 const card=page.locator('article.place-card');
 await expect(card.getByRole('heading',{name:'Houston',level:2})).toBeVisible({timeout:10_000});
 const shown=Date.now()-started;
 // The photo arrives, cropped in place, with its author and licence.
 await expect(card.locator('.place-hero')).toHaveClass(/is-loaded/,{timeout:10_000});
 await expect(card.locator('.place-hero-image')).toHaveAttribute('alt','Houston: Wikivoyage banner from Wikimedia Commons');
 if(photos['Houston City Hall Park banner.jpg'])await expect(card.locator('.place-credit')).toHaveText('Ed Schipul · CC BY 2.0');
 await expect(card.locator('.place-breadcrumb button')).toHaveText(['United States','Texas','Harris County']);
 // A city with no tagged news shows no news group.
 await expect(card.locator('tbody.place-news')).toHaveCount(0);
 await expect(card.locator('.place-kind')).toHaveText('City or town · Seat of a second-level division');
 const cell=(label:string)=>card.locator(`tr:has(> th:text-is("${label}")) > td`).first();
 await expect(cell('Population')).toHaveText('2,314,157');
 await expect(card.locator('tr:has(> th:text-is("Population")) > td.place-source')).toHaveText('GeoNames');
 await expect(cell('Position')).toHaveText('29.763° N, 95.363° W');
 await expect(cell('GeoNames')).toHaveText('4699066');
 await expect(cell('Wikidata')).toHaveText('Q16555');
 await expect(card.locator('.place-tiles .place-tile')).toHaveCount(1);
 await page.waitForTimeout(900);
 await page.screenshot({path:`${shots}/1-houston.png`});
 await page.locator('.world-map-detail-popup').screenshot({path:`${shots}/2-houston-card.png`});

 // Up to Texas in the same card: headline figures, parts and every figure group.
 await card.locator('.place-breadcrumb button',{hasText:'Texas'}).click();
 await expect(card.getByRole('heading',{name:'Texas',level:2})).toBeVisible({timeout:10_000});
 await expect(card.locator('.place-tile > span')).toHaveText(['People','Capacity','Airports','Conflict deaths']);
 await expect(card.locator('.place-tile strong').nth(0)).toHaveText('30M');
 await expect(card.locator('.place-tile strong').nth(2)).toHaveText('40');
 await expect(card.locator('.place-parts')).toHaveCount(2);
 // Towns largest first (Houston, 2.3 million, before Austin), then the counties, each row with its count.
 await expect(card.locator('tr:has(> th:text-is("Largest towns")) .place-links button')).toHaveText(['Houston','Austin']);
 await expect(card.locator('tr:has(> th:text-is("Counties and districts")) td.place-source')).toHaveText('2');
 const groups=await card.locator('tr.place-group th').allTextContents();
 expect(groups[0]).toBe('Place');
 expect(groups.some(text=>text.startsWith('OurAirports airports'))).toBe(true);
 const airports=card.locator('tbody',{has:page.locator('th',{hasText:'OurAirports airports'})});
 const before=await airports.locator('tr:has(> th[scope=row])').count();
 await airports.getByRole('button',{name:/Show all/}).click();
 expect(await airports.locator('tr:has(> th[scope=row])').count()).toBeGreaterThan(before);
 await page.waitForTimeout(900);
 await page.locator('.world-map-detail-popup').screenshot({path:`${shots}/3-texas-card.png`});
 await card.locator('.place-tiles').screenshot({path:`${shots}/4-texas-tiles.png`});

 // Down to a county with no photo and no position of its own: the card says so and shows the ground around the places
 // under it (owner, 28 Nov 2026: every location has an image), labelled as relief, never as a photo.
 await card.getByRole('button',{name:'Harris County',exact:true}).click();
 await expect(card.getByRole('heading',{name:'Harris County',level:2})).toBeVisible({timeout:10_000});
 await expect(card.locator('.place-credit')).toHaveText('No photo in Wikidata · relief from elevation data');
 await expect(card.locator('.place-hero')).toHaveClass(/is-relief/);await expect(card.locator('.place-hero')).toHaveClass(/is-loaded/);
 await expect(card.locator('.place-hero-image')).toHaveAttribute('alt','Harris County: relief of the ground around it, drawn from elevation data (not a photo)');
 await expect(card.locator('tr:has(> th:text-is("Picture")) > td').first()).toContainText(/^Relief of the ground, not a photo; raised ×[\d.]+; centred on the \d+ places? listed under it$/);
 await card.locator('.place-hero').screenshot({path:`${shots}/5a-harris-relief.png`});
 await page.locator('.world-map-detail-popup').screenshot({path:`${shots}/5-harris-no-photo.png`});

 // Up to the country: news tagged "United States" reaches the country record through the reviewed topic link.
 await card.locator('.place-breadcrumb button',{hasText:'United States'}).click();
 await expect(card.getByRole('heading',{name:'United States',level:2})).toBeVisible({timeout:10_000});
 const news=card.locator('tbody.place-news');
 await expect(news.locator('tr.place-group th')).toContainText('In the news');
 await expect(news.locator('tr:has(> th[scope=row]) td .place-link')).toHaveText(['Fixture: national weather service expands radar','Fixture: federal budget talks resume']);
 await news.scrollIntoViewIfNeeded();
 await page.locator('.world-map-detail-popup').screenshot({path:`${shots}/5b-country-news.png`});

 // Reopening a place already read is instant (session cache), and a narrow host gets a bottom sheet.
 await page.setViewportSize({width:760,height:820});
 await search.fill('Houston');
 await option.first().click();
 await page.getByRole('button',{name:'Place on map',exact:true}).click();
 await expect(card.getByRole('heading',{name:'Houston',level:2})).toBeVisible({timeout:5_000});
 await page.waitForTimeout(900);
 await page.screenshot({path:`${shots}/6-narrow.png`});
 const box=await page.locator('.world-map-detail-popup').boundingBox();
 expect(box!.y+box!.height).toBeGreaterThan(700);
 console.log(JSON.stringify({cardShownMs:shown,photos:Object.keys(photos).length?'real Wikimedia Commons copies':'drawn stand-in'}));
});

test('a searched place opens Saved views with an editable situation and no automatic watch', async ({ page }) => {
 await serve(page);
 await page.setViewportSize({ width: 1280, height: 800 });
 await page.goto('/dashboard/world-map');
 const search = page.getByRole('combobox', { name: '' });
 await expect(search).toBeVisible({ timeout: 60_000 });
 await search.fill('Houston');
 const list = page.locator('#world-map-search-suggestions');
 await list.getByRole('option', {name: /Houston/}).first().click({ timeout: 20_000 });
 await list.locator('..').getByRole('button', {name: 'Place on map'}).click();
 await expect(page.locator('article.place-card').getByRole('heading',{name:'Houston',level:2})).toBeVisible();
 const start = page.getByRole('button', { name: 'Watch as a situation', exact: true });
 await expect(start).toBeVisible();
 await start.click();
 const form = page.getByRole('dialog', { name: 'Situations' });
 await expect(form.getByLabel('Situation name')).toHaveValue(/^Houston/i);
 await expect(form.getByText(/Starting from a search for Houston/i)).toBeVisible();
 await expect(form.getByLabel('Headline question')).toHaveValue('');
 await expect(form.getByLabel('Words to watch')).toHaveValue(/Houston/i);
 await expect(form.getByRole('button', { name: 'Save and watch' })).toBeEnabled();
 await expect(page.getByRole('region', { name: /^Situation:/ })).toHaveCount(0);
 if (process.env.SITREP_SHOTS) await page.screenshot({ path: process.env.SITREP_SHOTS + '/synthetic-place-watch.png' });
});
