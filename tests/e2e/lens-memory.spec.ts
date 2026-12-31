import { expect, test } from '@playwright/test';
import sharp from 'sharp';

test.beforeEach(async ({page,baseURL})=>{
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==baseURL||url.pathname==='/api/opensecrets/feed')return route.abort();
  return route.continue();
 });
});

/** The whole path with no mocked Lens route: synthetic pictures, saved files in the fixture's own Memory, the real
 * comparison, and the way back to the saved file. */
async function drawn(seed: number, width = 900, height = 600) {
  let value = seed * 7919 + 13; const next = () => { value = (value * 1103515245 + 12345) & 0x7fffffff; return value / 0x7fffffff; };
  const color = () => `rgb(${Math.round(next() * 230)},${Math.round(next() * 230)},${Math.round(next() * 230)})`;
  let shapes = `<rect width="${width}" height="${height}" fill="${color()}"/>`;
  for (let index = 0; index < 34; index++) shapes += next() > 0.5 ? `<rect x="${next() * width * 0.95}" y="${next() * height * 0.95}" width="${20 + next() * 210}" height="${20 + next() * 190}" fill="${color()}"/>` : `<circle cx="${next() * width}" cy="${next() * height}" r="${12 + next() * 90}" fill="${color()}"/>`;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`)).jpeg({ quality: 90 }).toBuffer();
}

test('a saved cut of a picture is found with its reason, and leads back to the file; an unknown picture gets an honest no', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/dashboard/lens');
  const save = (name: string, bytes: Buffer) => page.evaluate(async ({name,data})=>{
    const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    const added=await fetch('/api/lens/pictures?name='+encodeURIComponent(name),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:bytes});
    const picture=await added.json(),path='/api/lens/pictures/'+picture.imageId;
    const prior=await (await fetch(path+'/finding')).json();
    if(prior.status!=='none')throw Error('Expected a fresh picture.');
    const read=await (await fetch(path+'/look')).json();
    const answer=await fetch(path+'/finding',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expected:null,
     finding:{version:4,pictureName:name,imageSha256:picture.sha256,width:read.width,height:read.height,hash:read.hash,
      metadata:read.metadata,...(read.file?{file:read.file}:{}),subjects:[],text:[],codes:[]}})});
    const result=await answer.json();
    if(!result.pin||result.status!=='found')throw Error(JSON.stringify(result));
    await fetch(path,{method:'DELETE'});
    return answer.status;
  },{name,data:bytes.toString('base64')});
  const place = await drawn(21), cut = await sharp(place).extract({ left: 100, top: 40, width: 560, height: 400 }).resize(440).greyscale().jpeg().toBuffer();
  expect(await save('Harbor cut.jpg', cut)).toBeLessThan(300);
  expect(await save('Another place.jpg', await drawn(22))).toBeLessThan(300);

  await page.locator('.lens-drop input[type=file]').setInputFiles({ name: 'harbor.jpg', mimeType: 'image/jpeg', buffer: place });
  await expect(page.getByRole('heading', { name: '1 match in your Memory' })).toBeVisible({ timeout: 30_000 });
  const best = page.locator('.lens-best');
  await expect(best.getByRole('heading')).toHaveText('The same picture, cut smaller');
  await expect(best).toContainText(/You saved it on .+ Its colors were removed\. Drag to compare\./);
  const slider = best.getByRole('slider'); await slider.focus(); await page.keyboard.press('End'); await expect(slider).toHaveValue('100');
  await expect(page.locator('.lens-where')).toContainText('You saved it');
  await best.getByRole('button', { name: 'Open the file' }).click();
  await expect(page.locator('[data-window-app="files"]')).toContainText('Harbor cut', { timeout: 30_000 });
  await page.locator('[data-window-app="files"]').getByRole('button', { name: /^Close / }).first().click();
  // A no is kept and can be taken back.
  await best.getByRole('button', { name: /^Not this/ }).click();
  await expect(page.getByRole('heading', { name: 'Nothing in your Memory looks like this' })).toBeVisible();
  await expect(page.locator('.lens-kept-card')).toContainText('You said no on');
  await page.getByRole('button', { name: /^Take back your no/ }).click(); await expect(best).toBeVisible();

  await page.getByRole('button', { name: 'New picture' }).click(); await page.getByRole('button', { name: 'Leave without saving' }).click();
  await page.locator('.lens-drop input[type=file]').setInputFiles({ name: 'unknown.jpg', mimeType: 'image/jpeg', buffer: await drawn(29) });
  await expect(page.getByRole('heading', { name: 'Nothing in your Memory looks like this' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/^Compared with \d+ pictures on this computer\. Your picture was not sent\.$/)).toBeVisible();
});

test('the file says what stands out, a place can be named, the shadows are checked and a look-up starts only when asked; all return with the saved finding', async ({ page }, info) => {
  test.setTimeout(120_000); const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const asked: string[] = [];
  await page.route('**/api/tools/investigate/domain', route => { asked.push(route.request().postDataJSON().subject); return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ tool: 'domain', subject: 'photos.example.org', title: 'photos.example.org', retrievedAt: new Date().toISOString(), summary: 'photos.example.org: registered 31 Aug 1995, held by the Internet Assigned Numbers Authority.', sections: [{ id: 'registration', title: 'Registration', facts: [{ label: 'Registered', value: '1995-08-31' }] }], sources: [{ name: 'Register', url: 'https://example.org', retrievedAt: new Date().toISOString() }], failed: [], entities: [], links: [], extra: { scans: [], archive: [] } }) }); });
  const bytes = await sharp(await drawn(41)).withExif({ IFD0: { Make: 'Sample Maker', Model: 'Model S', Software: 'Sample Editor 14', Copyright: 'https://photos.example.org/terms', DateTime: '2025:05:02 09:10:00' }, IFD2: { DateTimeOriginal: '2025:04:18 17:42:10' } }).jpeg({ quality: 88 }).toBuffer();
  const drop = page.locator('.lens-drop input[type=file]'), tab = (name: RegExp) => page.getByRole('region', { name: 'Findings' }).getByRole('tab', { name });
  await page.goto('/dashboard/lens'); await drop.setInputFiles({ name: 'rocks.jpg', mimeType: 'image/jpeg', buffer: bytes });
  // File: what stands out first, every detail below, and a register that is asked only on a press.
  await expect(tab(/^File: \d+ things? stands? out/)).toBeVisible({ timeout: 30_000 }); await tab(/^File/).click();
  const file = page.locator('.lens-file'); await expect(file.locator('.lens-findings')).toContainText('The file was changed 14 days after the picture was taken');
  await expect(file).toContainText('Model S'); await expect(file).toContainText('SHA-256'); expect(asked).toEqual([]);
  await file.getByRole('button', { name: 'See who runs it: photos.example.org' }).click(); await expect(file).toContainText('held by the Internet Assigned Numbers Authority'); expect(asked).toEqual(['photos.example.org']);
  await expect(page.getByText('The look-up of photos.example.org is ready'), 'the answer is on this page, so nothing announces it').toHaveCount(0);
  await page.screenshot({ path: info.outputPath('file.png') });
  // Where: nothing is known, so the place is named by hand; then the sun at that place and time.
  await tab(/^Where: Not known yet/).click(); await expect(page.getByRole('heading', { name: 'Not known yet' })).toBeVisible();
  await page.getByLabel('Name a place').fill('36.4602, -121.925'); await page.getByRole('button', { name: 'Find place' }).click();
  const place = page.locator('.lens-place'); await expect(place.getByRole('heading', { name: '36.4602, -121.9250' })).toBeVisible(); await expect(place.getByRole('button', { name: 'You chose it' })).toBeVisible();
  const sun = page.locator('.lens-sun'); await expect(sun).toContainText('At 17:42 the sun stood 24° high in the west. Shadows point to the east');
  await sun.getByLabel('Height of a thing').fill('1.8'); await sun.getByLabel('Length of its shadow').fill('3'); await expect(sun).toContainText('The shadow fits 09:09 and 17:05');
  await sun.getByLabel('Time there').fill('330'); await sun.getByLabel('Time there').blur(); await expect(sun.getByLabel('Time there')).toHaveValue('03:30'); await expect(sun).toContainText('At 03:30 the sun was down'); await sun.getByLabel('Time there').fill('17:42');
  await sun.getByRole('button', { name: 'Keep this check' }).click(); await expect(sun.getByRole('button', { name: 'Kept with the finding' })).toBeDisabled(); await page.screenshot({ path: info.outputPath('where.png') });
  await page.getByRole('button', { name: 'Save to Memory' }).click(); await expect(page.getByRole('button', { name: /Saved|Open in Memory|In Memory/ }).first()).toBeVisible({ timeout: 45_000 });
  // The same picture again: the place, the check and the look-up are back, and nothing is asked again.
  await page.reload(); await expect(page.locator('.lens-saved').first()).toBeVisible(); await drop.setInputFiles({ name: 'rocks.jpg', mimeType: 'image/jpeg', buffer: bytes });
  await expect(tab(/^Where: 36\.4602, -121\.9250$/)).toBeVisible({ timeout: 45_000 }); await tab(/^Where/).click(); await expect(sun.getByLabel('Height of a thing')).toHaveValue('1.8'); await expect(sun.getByRole('button', { name: 'Kept with the finding' })).toBeVisible();
  await tab(/^File/).click(); await expect(file).toContainText('held by the Internet Assigned Numbers Authority'); await expect(file.getByRole('button', { name: 'Open record' })).toBeVisible();
  await expect(page.getByRole('button',{name:'Look it up'})).toHaveCount(0);
  await expect(page.getByRole('tab',{name:/On the web/})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('reopened-file.png')});
  await page.setViewportSize({width:720,height:760});
  await page.evaluate(()=>document.documentElement.classList.add('theme-dark'));
  await tab(/^What it is/).click();
  await page.getByLabel('Label selected region').fill('Coastal rocks');
  await page.getByRole('button',{name:'Use as label'}).click();
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByRole('button',{name:'Saved in Memory'})).toBeVisible();
  await page.screenshot({path:info.outputPath('reopened-dark-compact.png')});
  await page.getByRole('button',{name:'New picture'}).click();
  await expect(page.locator('.lens-saved').first()).toContainText('Coastal rocks');
  await page.locator('.lens-saved').first().getByRole('button',{name:/^Coastal rocks/}).click();
  await expect(page.locator('.lens-chosen')).toContainText('Coastal rocks');
  // A second view withdraws this exact card, including while the original pixels are warm.
  await expect(page.locator('.lens-frame')).toBeVisible();
  const withdrawn=await page.evaluate(async()=>{
    const {items}=await (await fetch('/api/lens/findings')).json();
    const {recordId,pin}=items.find((item:{title:string})=>item.title.startsWith('Coastal rocks'));
    const response=await fetch('/api/lens/findings/trash',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({recordId,pin})});
    window.dispatchEvent(new CustomEvent('world-memory:invalidated'));
    return response.ok;
  });
  expect(withdrawn).toBe(true);
  await expect(page.getByRole('alert').filter({hasText:'Lens cannot confirm access'})).toBeVisible();
  await expect(page.locator('.lens-frame,.lens-chosen')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('withdrawn-dark-compact.png')});
  await page.getByRole('button',{name:'Close picture'}).click();
  await expect(page.locator('.lens-drop input[type=file]')).toHaveCount(1);
  await expect(page.getByRole('button',{name:/^Coastal rocks/})).toHaveCount(0);
  expect(asked).toEqual(['photos.example.org']); expect(errors).toEqual([]);
});

test('personal and refused lookups stay separate while a TIFF label saves and reopens', async ({page},info)=>{
  test.setTimeout(90_000);
  const personal={tool:'username',subject:'synthetic_profile',title:'Synthetic user',summary:'Synthetic account answer.',
    retrievedAt:'2026-12-29T12:00:00.000Z',sections:[],sources:[],failed:[],entities:[],links:[],extra:null};
  const domain={...personal,tool:'domain',subject:'synthetic.example.org',title:'Synthetic site',summary:'Synthetic domain answer.'};
  const attempts:string[]=[],submitted:string[]=[];
  page.on('request',request=>{
    if(request.method()!=='POST')return;
    if(request.url().endsWith('/lookup-result'))attempts.push(request.postDataJSON().tool);
    if(request.url().endsWith('/finding'))submitted.push(request.postData()||'');
  });
  await page.route('**/api/tools/investigate/username',route=>route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({type:'result',result:personal})+'\n'}));
  await page.route('**/api/tools/investigate/domain',route=>route.fulfill({json:domain}));
  await page.goto('/dashboard/lens');
  // The public answer was already saved by Tools with its own permissions.
  const seeded=await page.evaluate(async result=>(await fetch('/api/tools/investigate/save',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(result)})).ok,domain);
  expect(seeded).toBe(true);
  const buffer=await sharp(await drawn(53,320,240)).tiff().toBuffer();
  await page.locator('.lens-drop input[type=file]').setInputFiles({name:'sample.tiff',mimeType:'image/tiff',buffer});
  await page.getByLabel('Find reference pictures for').fill('Synthetic shapes');
  await page.getByRole('button',{name:'Use as label'}).click();
  await page.getByRole('tab',{name:/^Words/}).click();
  const field=page.getByLabel('Look up a website, name, company or address');
  await field.fill('@synthetic_profile');await field.press('Enter');
  await expect(page.locator('.lens-follow')).toContainText(personal.summary);
  await expect(page.locator('.lens-follow')).toContainText('This answer stays in Tactical Tools.');
  const omit=page.getByRole('button',{name:'Leave out unshared lookups'});
  await expect(omit).toHaveCount(0);
  await field.fill(domain.subject);await field.press('Enter');
  await expect(omit).toBeVisible();
  const save=page.getByRole('button',{name:'Save to Memory'});
  await save.click();
  await expect(page.getByText(/Lens could not share a lookup/)).toBeVisible();
  expect(attempts).toEqual(['domain']);expect(submitted).toHaveLength(0);
  const one=page.getByRole('button',{name:'Leave synthetic.example.org out of this finding'});
  await one.locator('xpath=ancestor::li').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('refused-blue.png')});
  await page.setViewportSize({width:720,height:760});
  await page.evaluate(()=>document.documentElement.classList.add('theme-dark'));
  await one.locator('xpath=ancestor::li').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('refused-dark-compact.png')});
  await one.press('Enter');
  await expect(omit).toHaveCount(0);
  await expect(page.locator('.lens-follow')).toContainText(domain.summary);
  await page.getByRole('tab',{name:/^File/}).click();
  await save.click();
  await expect(page.getByRole('button',{name:'Saved in Memory'})).toBeVisible({timeout:30_000});
  expect(attempts).toEqual(['domain']);expect(submitted).toHaveLength(1);
  expect(submitted[0]).not.toMatch(/followUps|synthetic_profile|synthetic\.example\.org/);
  await page.reload();
  await page.locator('.lens-saved').getByRole('button',{name:/^Synthetic shapes/}).click();
  await expect(page.locator('.lens-chosen')).toContainText('Synthetic shapes');
  await page.getByRole('tab',{name:/^File/}).click();
  await expect(page.locator('.lens-file')).toContainText('TIFF');
  await expect(page.locator('.lens-file')).not.toContainText('Saved lookups');
  await page.locator('.lens-file').getByText(/^TIFF,/).scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('reopened-tiff.png')});
});

test('a lost lookup receipt retries against the same record without another provider call',async({page})=>{
  test.setTimeout(90_000);
  const domain={tool:'domain',subject:'retry.example.org',title:'Synthetic domain',summary:'Synthetic register entry.',
    retrievedAt:'2026-12-29T12:00:00.000Z',sections:[],sources:[],failed:[],entities:[],links:[],extra:null};
  const receipts:string[]=[];
  let asked=0;
  await page.route('**/api/tools/investigate/domain',route=>{asked++;return route.fulfill({json:domain});});
  await page.route('**/api/lens/pictures/*/lookup-result',async route=>{
    const response=await route.fetch();
    expect(response.status()).toBe(200);
    receipts.push((await response.json()).recordId);
    if(receipts.length===1)return route.abort('connectionclosed');
    return route.fulfill({response});
  });
  await page.goto('/dashboard/lens');
  await page.locator('.lens-drop input[type=file]').setInputFiles({name:'retry.jpg',mimeType:'image/jpeg',buffer:await drawn(59)});
  await page.getByRole('tab',{name:/^Words/}).click();
  const field=page.getByLabel('Look up a website, name, company or address');
  await field.fill(domain.subject);await field.press('Enter');
  await expect(page.getByRole('button',{name:'Leave out unshared lookups'})).toBeVisible();
  const save=page.getByRole('button',{name:'Save to Memory'});
  await save.click();
  await expect(page.getByText(/Lens could not share a lookup/)).toBeVisible();
  await expect(page.locator('.lens-follow')).toContainText('Unified Memory did not confirm this save.');
  await save.click();
  await expect(page.getByRole('button',{name:'Saved in Memory'})).toBeVisible({timeout:30_000});
  expect(receipts[0]).toBeTruthy();expect(receipts).toEqual([receipts[0],receipts[0]]);
  await page.getByRole('tab',{name:/^File/}).click();
  await expect(page.locator('.lens-file')).toContainText(domain.summary);
  expect(asked).toBe(1);
});
