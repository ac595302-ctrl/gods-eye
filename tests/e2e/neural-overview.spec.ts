import { expect, test } from "@playwright/test";
test('overview rests at idle and wakes for tween, resize, visibility and context restoration', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).overviewDraws = 0;
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      // The token field draws instanced (F-363): count every draw entry point the context has.
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
        const original = (prototype as any)[name];
        if (typeof original !== 'function') continue;
        (prototype as any)[name] = function(...args: unknown[]) {
          (window as any).overviewDraws++;
          return Reflect.apply(original, this, args);
        };
      }
    }
  });
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=5000');
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBe(1);
  // Optional layers (community halos, Build presentation) attach to the overview's own scene.
  expect(await page.evaluate(() => { const engine = (window as any).neuralFixtureEngine.current; return Boolean(engine.scene()?.isScene && engine.canvas() && engine.camera()?.isPerspectiveCamera); }), 'the overview exposes its scene, canvas and camera').toBe(true);
  const draws = () => page.evaluate(() => (window as any).overviewDraws as number);
  await page.waitForTimeout(500);
  const idle = await draws();
  await page.waitForTimeout(700);
  expect(await draws(), 'Settled graph does not keep issuing GPU draws.').toBe(idle);
  await page.evaluate(() => (window as any).neuralFixtureEngine.current.cameraPosition({ x: 0, y: 0, z: 425 }, { x: 0, y: 0, z: 0 }, 300));
  await expect.poll(() => page.evaluate(() => Math.round((window as any).neuralFixtureEngine.current.cameraPosition().z))).toBe(425);
  expect(await draws()).toBeGreaterThan(idle);
  await page.waitForTimeout(1500);
  const afterTween = await draws();
  await page.waitForTimeout(700);
  expect(await draws(), 'Camera tween finishes and rests again.').toBe(afterTween);
  await page.setViewportSize({ width: 700, height: 500 });
  await expect.poll(draws).toBeGreaterThan(afterTween);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    (window as any).neuralFixtureEngine.current.cameraPosition({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 }, 0);
  });
  const hidden = await draws();
  await page.waitForTimeout(700);
  expect(await draws(), 'Hidden document has no outstanding redraw work.').toBe(hidden);
  await page.evaluate(() => {
    delete (document as any).hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(draws).toBeGreaterThan(hidden);
  await page.locator('canvas').evaluate(canvas => {
    const extension = (canvas as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context');
    (window as any).restoreOverviewContext = () => extension!.restoreContext();
    extension!.loseContext();
  });
  await page.waitForTimeout(500);
  const lost = await draws();
  await page.evaluate(() => (window as any).restoreOverviewContext());
  await expect.poll(draws).toBeGreaterThan(lost);
  expect(await page.evaluate(() => performance.getEntriesByName('memory:first-rendered-frame').length), 'Wake-ups do not rebuild layout.').toBe(1);
});
for (const count of [5000, 100000])
  test(`batched overview qualifies ${count} synthetic nodes`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(`/tests/e2e/fixtures/neural-renderer.html?nodes=${count}`);
    await expect(
      page.locator('[data-renderer="batched-overview"]'),
    ).toBeVisible();
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              performance.getEntriesByName("memory:first-rendered-frame")
                .length,
          ),
        { timeout: 20000 },
      )
      .toBeGreaterThan(0);
    const metrics = await page.evaluate(async () => {
      const start = performance
          .getEntriesByName("memory:renderer-init")
          .at(-1)!,
        first = performance
          .getEntriesByName("memory:first-rendered-frame")
          .at(-1) as PerformanceMark;
      const intervals: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 30; i++) {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
        const now = performance.now();
        intervals.push(now - last);
        last = now;
      }
      intervals.sort((a, b) => a - b);
      return {
        firstFrameMs: first.startTime - start.startTime,
        detail: first.detail,
        medianFrameMs: intervals[15],
        heapBytes: (performance as any).memory?.usedJSHeapSize,
      };
    });
    console.log(JSON.stringify({ nodes: count, ...metrics }));
    expect(metrics.detail.drawCalls).toBeLessThanOrEqual(2);
    expect(metrics.detail.bufferBytes).toBeLessThan(20 * 1024 * 1024);
    expect(metrics.medianFrameMs).toBeLessThan(125);
    await page
      .getByRole("button", { name: "Lock Neural Map navigation" })
      .click();
    await expect(
      page.getByRole("button", { name: "Unlock Neural Map navigation" }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Unlock Neural Map navigation" })
      .click();
    const target = await page.evaluate(() => (window as any).neuralFixtureProject(0));
    const canvas = page.locator("canvas");
    await canvas.click({ position: target });
    await expect(page.getByTestId("selection")).not.toHaveText("");
    await page.setViewportSize({ width: 700, height: 500 });
    await expect.poll(()=>canvas.evaluate(node=>Math.round(node.getBoundingClientRect().width))).toBe(624);
    await expect(page.getByTestId("selection")).not.toHaveText("");
    expect(
      await page.evaluate(
        () =>
          performance.getEntriesByName("memory:first-rendered-frame").length,
      ),
      "control/resize updates do not rebuild the worker or scene",
    ).toBe(1);
    await page.screenshot({ path: info.outputPath(`overview-${count}.png`) });
    expect(errors).toEqual([]);
  });

test('detailed 5k keeps one canvas and camera across relation pages, dims cluster context and restores it',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=5000');
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBe(1);
 await page.evaluate(()=>{
  (window as any).savedNeuralCanvas=document.querySelector('canvas');
  const engine=(window as any).neuralFixtureEngine.current;
  (window as any).savedNeuralPose=engine.cameraPosition();
  (window as any).savedNeuralPositions=(window as any).neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z]);
 });
 await page.getByRole('button',{name:'Add recorded fixture links'}).click();
 await expect(page.getByTestId('edge-count')).toHaveText('9997');
 await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureEngine.current.scene().children.find((n:any)=>n.type==='LineSegments')?.geometry.attributes.position.count)).toBe(19994);
 expect(await page.evaluate(()=>document.querySelector('canvas')===(window as any).savedNeuralCanvas)).toBe(true);
 // OrbitControls' round trip through spherical coordinates may change the last binary digit.
 const pose=await page.evaluate(()=>(window as any).savedNeuralPose);
 expect(await page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition())).toEqual({
  ...pose, x:expect.closeTo(pose.x,11), y:expect.closeTo(pose.y,11), z:expect.closeTo(pose.z,11),
 });
 expect(await page.evaluate(()=>(window as any).neuralFixtureNodes.map((n:any)=>[n.x,n.y,n.z]))).toEqual(await page.evaluate(()=>(window as any).savedNeuralPositions));
 const counts=await page.evaluate(()=>{const scene=(window as any).neuralFixtureEngine.current.scene();return {nodes:scene.getObjectByName('neural-tokens')?.count,opacity:scene.children.find((n:any)=>n.type==='LineSegments')?.material.opacity};});
 expect(counts.nodes).toBe(5000);expect(counts.opacity).toBeGreaterThan(.4);
 await page.screenshot({path:info.outputPath('neural-5000-detailed-actual-component.png')});
 await page.getByRole('button',{name:'Focus fixture cluster'}).click();
 await expect.poll(()=>page.evaluate(()=>{const mesh=(window as any).neuralFixtureEngine.current.scene().getObjectByName('neural-tokens');return [...Array.from(mesh.tint.slice(300,303)) as number[],mesh.kind[402]];})).not.toEqual(await page.evaluate(()=>{const mesh=(window as any).neuralFixtureEngine.current.scene().getObjectByName('neural-tokens');return [...Array.from(mesh.tint.slice(0,3)) as number[],mesh.kind[2]];}));
 await page.screenshot({path:info.outputPath('neural-5000-cluster-focus-actual-component.png')});
 await page.getByRole('button',{name:'Focus fixture cluster'}).click();
 const target=await page.evaluate(()=>(window as any).neuralFixtureProject(0));await page.locator('canvas').click({position:target});
 await expect(page.getByTestId('selection')).not.toHaveText('');
 expect(await page.evaluate(()=>performance.getEntriesByName('memory:renderer-init').length)).toBe(1);expect(errors).toEqual([]);
});

 test('five thousand connected records remain inspectable through node pagination and zoom',async({page},info)=>{
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=2001&story=1');
  await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length),{timeout:25000}).toBe(1);
  await page.evaluate(()=>{(window as any).pageCanvas=document.querySelector('canvas');(window as any).pagePose=(window as any).neuralFixtureEngine.current.cameraPosition();});
  await page.getByRole('button',{name:'Fixture 5000',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).neuralFixtureEngine.current.scene().getObjectByName('neural-tokens')?.count),{timeout:25000}).toBe(5000);
  expect(await page.evaluate(()=>document.querySelector('canvas')===(window as any).pageCanvas)).toBe(true);
  expect(await page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition())).toEqual(await page.evaluate(()=>(window as any).pagePose));
  const target=await page.evaluate(()=>{const engine=(window as any).neuralFixtureEngine.current,node=(window as any).neuralFixtureNodes[501];engine.cameraPosition({x:node.x,y:node.y,z:node.z+130},{x:node.x,y:node.y,z:node.z},0);return {x:0,y:0};});
  await page.waitForTimeout(700);const center=await page.evaluate(()=>(window as any).neuralFixtureProject(501));await page.locator('canvas').click({position:center});
  await expect(page.getByTestId('selection')).not.toHaveText('');
  await page.screenshot({path:info.outputPath('neural-5000-connected-neighborhood-actual-component.png')});
 });

for(const count of [1200,5000])test(`compact presentation restore preserves actual ${count}-node layout and camera after renderer retirement`,async({page},info)=>{
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes='+count+'&restore=1');
 await expect.poll(()=>page.evaluate(()=>Boolean((window as any).fixtureLayout)),{timeout:30000}).toBe(true);
 await page.evaluate(()=>{(window as any).neuralFixtureEngine.current.cameraPosition({x:150,y:-30,z:450},{x:10,y:20,z:5},0);});
 await expect.poll(()=>page.evaluate(()=>(window as any).fixtureCamera?.position.x)).toBeCloseTo(150,0);
 const saved=await page.evaluate(()=>({positions:Array.from((window as any).fixtureLayout.positions.slice(0,30)),pose:(window as any).fixtureCamera}));
 await page.getByRole('button',{name:'Unmount fixture',exact:true}).click();await expect(page.locator('canvas')).toHaveCount(0);
 await page.getByRole('button',{name:'Mount fixture',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>Boolean((window as any).neuralFixtureEngine.current?.controls())),{timeout:15000}).toBe(true);
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:camera-restored').length)).toBeGreaterThan(0);
 const restored=await page.evaluate(()=>({positions:(window as any).neuralFixtureNodes.slice(0,10).flatMap((node:any)=>[node.x,node.y,node.z]),pose:{position:(window as any).neuralFixtureEngine.current.cameraPosition(),target:(window as any).neuralFixtureEngine.current.controls().target}}));
 for(let i=0;i<saved.positions.length;i++)expect(restored.positions[i]).toBeCloseTo(saved.positions[i] as number,2);
 for(const part of ['position','target'])for(const axis of ['x','y','z'])expect(restored.pose[part][axis]).toBeCloseTo(saved.pose[part][axis],2);
 await page.screenshot({path:info.outputPath(`neural-${count}-restored-layout-camera.png`)});
});

for(const count of [16,100,500])test(`settled ${count}-node detailed maps rest their GPU and wake for pointer input, camera tweens and resize`,async({page})=>{
 await page.addInitScript(()=>{(window as any).detailedDraws=0;for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){const original=(prototype as any)[name];if(typeof original!=='function')continue;(prototype as any)[name]=function(...args:unknown[]){(window as any).detailedDraws++;return Reflect.apply(original,this,args);};}});
 await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes='+count);
 await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:engine-stop').length),{timeout:25000}).toBeGreaterThan(0);
 await page.mouse.move(4,4);await page.waitForTimeout(1400);
 const draws=()=>page.evaluate(()=>(window as any).detailedDraws as number);
 const idle=await draws();await page.waitForTimeout(650);expect(await draws(),'A settled detailed graph stops drawing.').toBe(idle);
 const hit=await page.evaluate(()=>{for(let i=0;i<(window as any).neuralFixtureNodes.length;i++){const p=(window as any).neuralFixtureProject(i),size=(window as any).neuralFixtureSizeCommits.at(-1);if(p.x>130&&p.x<size.width-130&&p.y>130&&p.y<size.height-130)return p;}});
 expect(hit).toBeTruthy();
 const bounds=(await page.locator('canvas').boundingBox())!;await page.mouse.move(bounds.x+hit.x,bounds.y+hit.y);await page.waitForTimeout(120);await page.mouse.click(bounds.x+hit.x,bounds.y+hit.y);await expect(page.getByTestId('selection')).not.toBeEmpty();

 const canvas=page.locator('canvas'),box=(await canvas.boundingBox())!;
 await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);await expect.poll(draws).toBeGreaterThan(idle);
 await page.mouse.down();await page.mouse.move(box.x+box.width*.6,box.y+box.height*.6,{steps:8});await page.mouse.up();
 await page.evaluate(()=>(window as any).neuralFixtureEngine.current.cameraPosition({x:0,y:0,z:425},{x:0,y:0,z:0},300));
 await expect.poll(()=>page.evaluate(()=>Math.round((window as any).neuralFixtureEngine.current.cameraPosition().z))).toBe(425);
 await page.mouse.move(4,4);await page.waitForTimeout(1800);const rest=await draws();await page.waitForTimeout(650);expect(await draws()).toBe(rest);
 await page.setViewportSize({width:1100,height:800});await expect.poll(draws).toBeGreaterThan(rest);
 await page.waitForTimeout(1500);const resized=await draws();await page.waitForTimeout(650);expect(await draws()).toBe(resized);
});

test('dense map areas enumerate visible records, open the exact member and restore the camera', async ({ page }) => {
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=50000&news=1');
  const buttons = page.getByRole('button', {name:/^Browse area /});
  await expect(buttons.first()).toBeVisible({timeout:25_000});
  const camera = () => page.evaluate(() => {
    const engine = (window as any).neuralFixtureEngine.current;
    const {x,y,z} = engine.cameraPosition();
    return [x,y,z,...engine.controls().target.toArray()].map(n => Math.round(n * 1e4));
  });
  const original = await camera();
  const coverage = await page.evaluate(() => {
    const fixture = window as any;
    const camera = fixture.neuralFixtureEngine.current.camera();
    const point = camera.position.clone();
    return fixture.neuralFixtureNodes.filter((node: any) => {
      point.set(node.x,node.y,node.z).project(camera);
      return Math.abs(point.z) <= 1 && point.x >= -1 && point.x < 1 && point.y > -1 && point.y <= 1;
    }).length;
  });
  const counts = await buttons.evaluateAll(nodes => nodes.map(el => Number(el.getAttribute('data-members'))));
  expect(counts.length).toBeLessThanOrEqual(6);
  expect(counts.reduce((sum, n) => sum + n, 0)).toBe(coverage);
  const busiest = buttons.nth(counts.indexOf(Math.max(...counts)));
  await busiest.press('Enter');
  const panel = page.getByRole('region', {name:'Records in map area'});
  await expect(panel).toBeVisible();
  await panel.getByRole('button', {name:'Next records'}).click();
  await expect(panel.getByText(/^13–24 of /)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(busiest).toBeFocused();
  expect(await camera()).toEqual(original);
  await busiest.click();
  await panel.getByLabel('Record type in this area').selectOption('source');
  const zoom = panel.getByRole('button', {name:/^Zoom to Synthetic article/}).first();
  const label = (await zoom.getAttribute('aria-label'))!.slice('Zoom to '.length);
  const [id, x, y, z] = await page.evaluate(name => {
    const node = (window as any).neuralFixtureNodes.find((n: any) => n.name === name);
    return [node.id,...[node.x,node.y,node.z].map(value => Math.round(value * 1e4))];
  }, label);
  const search = panel.getByRole('searchbox', {name:'Search names in this area'});
  await search.fill('missing name');
  await expect(panel.getByText('0 matches')).toBeVisible();
  await search.fill(label.toUpperCase());
  await expect(panel.getByText('1–1 of 1')).toBeVisible();
  await zoom.click();
  await expect(page.getByTestId('selection')).toHaveText(id);
  await expect.poll(async () => (await camera()).slice(3)).toEqual([x,y,z]);
  await page.getByRole('button', {name:'Back to areas'}).click();
  await expect.poll(camera).toEqual(original);
  await expect(page.getByTestId('selection')).toBeEmpty();
  await expect(buttons.first()).toBeVisible();
  await page.getByRole('button', {name:'Lock Neural Map navigation'}).click();
  await buttons.first().click();
  await expect(panel.getByRole('button', {name:/^Zoom to /}).first()).toBeDisabled();
  expect(await camera()).toEqual(original);
});

test('area navigation survives fresh node objects for the same edges page and retires on scope changes', async ({page}) => {
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=8000&areaPaging=1');
  const areas = page.getByRole('button', {name:/^Browse area /});
  await expect(areas.first()).toBeVisible({timeout:25_000});
  const back = page.getByRole('button', {name:'Back to areas'});
  const inspect = async () => {
    await areas.first().press('Enter');
    const zoom = page.getByRole('region', {name:'Records in map area'}).getByRole('button', {name:/^Zoom to Event /}).first();
    const id = (await zoom.getAttribute('aria-label'))!.replace('Zoom to Event ', 'n');
    await zoom.press('Enter');
    await expect(page.getByTestId('selection')).toHaveText(id);
    expect(await page.evaluate(() => (window as any).neuralFixtureAreaClick)).toEqual(id);
    await expect(back).toBeVisible();
  };
  await inspect();
  await page.getByRole('button', {name:'Add recorded fixture links'}).click();
  await expect(page.getByTestId('edge-count')).toHaveText('15997');
  await back.click();
  await expect(page.getByTestId('selection')).toBeEmpty();
  await inspect();
  await page.getByLabel('Fixture search').fill('new scope');
  await expect(back).toHaveCount(0);
  await page.getByLabel('Fixture search').clear();
  await expect(back).toHaveCount(0);
});

test('partial scans suspend connectivity claims without moving the map', async ({page}) => {
  await page.setViewportSize({width:1360,height:800});
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?coverageFixture=1&nodes=6000');
  const structure = page.locator('[data-structure] .neural-area-count');
  await expect(structure).toHaveCount(2,{timeout:25_000});
  const original = () => page.evaluate(() => {
    const fixture=window as any;
    return [fixture.neuralFixtureEngine.current.cameraPosition(),...fixture.neuralFixtureNodes.slice(0,5).map(
      (node:any)=>[node.x,node.y,node.z])];
  });
  const before = await original();
  const retry = page.getByRole('button',{name:'Toggle scan'});
  await retry.click();
  await expect(structure).toHaveCount(0);
  const screen = page.getByRole('group',{name:/6,?000 records by screen position/});
  await expect(screen.getByRole('button',{name:/^Browse area /}).first()).toBeVisible();
  expect(await original()).toEqual(before);
  await retry.click();
  await expect(structure).toHaveCount(2);
  expect(await original()).toEqual(before);
});

test('a dense scan reports the link budget separately from loaded links',async({page})=>{
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?coverageFixture=1&nodes=50002&dense=1');
  await expect(page.getByTestId('edge-count')).toHaveText('200004');
  await expect(page.getByTestId('limited-links')).toHaveText('200000',{timeout:30_000});
  await expect(page.locator('[data-structure]')).toHaveCount(0);
  await page.getByRole('button',{name:'Toggle fixture density'}).click();
  await expect(page.getByTestId('limited-links')).toBeEmpty({timeout:30_000});
});

test('a replaced scene cannot open an old record while the next layout is pending',async({page},info)=>{
  await page.addInitScript(()=>{
    const Native=window.Worker;
    window.Worker=class extends Native {
      override postMessage(message:any,transfer?:any){
        if(message?.seed?.length===2001*3){
          (window as any).finishReplacement=()=>super.postMessage(message,transfer);
          return;
        }
        super.postMessage(message,transfer);
      }
    };
  });
  await page.goto('/tests/e2e/fixtures/neural-renderer.html?nodes=5000');
  await expect.poll(()=>page.evaluate(()=>performance.getEntriesByName('memory:first-rendered-frame').length)).toBe(1);
  const bounds=(await page.locator('canvas').boundingBox())!;
  const oldPoints=await page.evaluate(()=>{
    const fixture=window as any;
    return Array.from({length:50},(_,i)=>fixture.neuralFixtureProject(4000+i) as {x:number;y:number})
      .filter(p=>p.y>180 && p.y<innerHeight-80 && p.x>80 && p.x<innerWidth-80);
  });
  // Find a real raycast hit outside the next 2,001 records. Several
  // projected coordinates may land behind a nearer record on this GPU.
  let point:{x:number;y:number}|undefined;
  for(const candidate of oldPoints.slice(0,16)){
    await page.mouse.move(bounds.x+candidate.x,bounds.y+candidate.y);
    await page.waitForTimeout(120);
    const hit=await page.evaluate(()=>(window as any).neuralFixtureCanvasHover);
    if(Number(hit?.slice(1))>=2001){point=candidate;break;}
  }
  if(!point)throw Error('No retired record found at the projected points');
  await page.getByRole('button',{name:'Fixture 2001'}).click();
  await page.waitForFunction(()=>!!(window as any).finishReplacement);
  const updating=page.getByText('Updating map…',{exact:true});
  await expect(updating).toBeVisible();
  await page.mouse.click(bounds.x+point.x,bounds.y+point.y);
  await page.screenshot({path:info.outputPath('retired-scene.png')});
  await expect(page.getByTestId('selection')).toBeEmpty({timeout:1000});
  expect(await page.evaluate(()=>(window as any).neuralFixtureCanvasHover)).toBeFalsy();
  await page.evaluate(()=>(window as any).finishReplacement());
  await expect.poll(()=>page.evaluate(()=>Number.isFinite((window as any).neuralFixtureNodes[0].x))).toBe(true);
  await expect(updating).toHaveCount(0);
  const projected=await page.evaluate(()=>{
    for(let i=0;i<2001;i++){
      const p=(window as any).neuralFixtureProject(i);
      if(p.x>140&&p.x<innerWidth-140&&p.y>180&&p.y<innerHeight-120)return p;
    }
  });
  await page.mouse.click(bounds.x+projected.x,bounds.y+projected.y);
  await expect(page.getByTestId('selection')).toHaveText(/^n\d+$/);
  expect(Number((await page.getByTestId('selection').textContent())!.slice(1))).toBeLessThan(2001);
});
