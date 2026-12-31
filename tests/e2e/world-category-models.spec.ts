import {expect,test} from '@playwright/test';

// Browser fixture capture: SYNTHETIC globe (no Google imagery), MADE-UP positions. Shows the category models only.
const shots=process.env.CATEGORY_SHOTS||'test-results/world-category-models';
for(const view of ['pacific','atlantic','japan','iceland','texas','texasClose','population'])
test(`category models draw one instanced mesh per category (${view})`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/tests/e2e/fixtures/world-category-models.html?view='+view);
 const overlay=page.getByLabel('Category models');
 await expect(overlay).toHaveAttribute('data-model-count',/^\d+$/,{timeout:30_000});
 const fixture=await page.evaluate(()=>(window as any).categoryFixture);
 const drawCalls=Number(await overlay.getAttribute('data-draw-calls'));
 expect(Number(await overlay.getAttribute('data-model-count'))).toBe(fixture.rows);
 expect(drawCalls).toBe(fixture.categories);
 const timing=await page.evaluate(async()=>{const map=document.querySelector('div') as any;const started=performance.now();for(let i=0;i<30;i++){await new Promise(r=>requestAnimationFrame(r));}return (performance.now()-started)/30;});
 console.log(JSON.stringify({view,models:fixture.rows,drawCalls,frameMs:Number(timing.toFixed(2))}));
 await page.waitForTimeout(500);
 await page.screenshot({path:`${shots}/${view}.png`});
 expect(errors).toEqual([]);
});

// News cards as HTML above the map (29 Nov 2026: inside the map, every look's filter dimmed them). SYNTHETIC globe.
for(const look of ['ops','construct'])
test(`news cards sit on their place and keep readable contrast (${look})`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(`/tests/e2e/fixtures/world-category-models.html?view=atlantic&cards&look=${look}`);
 const card=page.getByRole('button',{name:/Fixture story at the centre/});
 await expect(card).toBeVisible({timeout:30_000});
 const size=page.viewportSize()!,box=(await card.boundingBox())!;
 // The camera looks straight down at the view centre: the dot under the card's stem is the middle of the view.
 expect(Math.abs(box.x+box.width/2-size.width/2)).toBeLessThan(2);
 expect(box.y+box.height).toBeGreaterThan(size.height/2-16);expect(box.y+box.height).toBeLessThan(size.height/2-8);
 const contrast=await card.evaluate(node=>{
  const parse=(value:string)=>value.match(/[\d.]+/g)!.map(Number),lum=([r,g,b]:number[])=>{const c=[r,g,b].map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;});return .2126*c[0]+.7152*c[1]+.0722*c[2];};
  const text=parse(getComputedStyle(node.querySelector('strong')!).color),[r,g,b,a=1]=parse(getComputedStyle(node).backgroundColor);
  const back=[r*a+5*(1-a),g*a+13*(1-a),b*a+23*(1-a)];// over the fixture's dark page
  const [hi,lo]=[lum(text),lum(back)].sort((x,y)=>y-x);return (hi+.05)/(lo+.05);});
 expect(contrast).toBeGreaterThan(9);
 await expect(page.getByRole('button',{name:/A second fixture story/})).toBeVisible();
 await card.click();expect(await page.evaluate(()=>(window as any).cardClicked)).toBe('centre');
 await page.screenshot({path:`${shots}/cards-${look}.png`});
 expect(errors).toEqual([]);
});
