import {test,expect} from '@playwright/test';
import {runSceneScript} from '../../src/shared/sceneScript/runSceneScript';

// A construct the model wrote as a scene script (12 Dec 2026) opens with its adjustable values. Moving one runs the
// same script again in the page, with no model call; the change is one undoable scene edit, and it survives Save and
// reopen. The model reply is synthetic and served here; no model runs.
const script=`scene({title: "Stool", summary: "A synthetic three-legged stool.", space: "object", units: "cm", basis: "Illustration; typical stool dimensions."})
const legs = param("legs", 3, {min: 3, max: 6, step: 1})
const height = param("height", 45, {min: 30, max: 75, unit: "cm"})
const backrest = param("backrest", false)
group("wood", {color: "#a77b52", material: "matte"})
cylinder("seat", {size: [34, 3, 34], at: [0, height - 1.5, 0], fillet: 0.8})
for (let i = 0; i < legs; i++) {
  const a = i / legs * Math.PI * 2, foot = [Math.cos(a) * 15, 0, Math.sin(a) * 15], top = [Math.cos(a) * 11, height - 2, Math.sin(a) * 11]
  path(\`leg-\${i + 1}\`, {points: [foot, vec.lerp(foot, top, 0.5), top]})
}
if (backrest) box("backrest", {size: [30, 22, 2], at: [0, height + 12, -14]})`;

test('a scripted construct adjusts in place, undoes, and keeps its values through Save and reopen',async({page})=>{
 test.setTimeout(150000);await page.setViewportSize({width:1540,height:960});
 const ran=runSceneScript(script,{maxNodes:20000});if('problem' in ran)throw new Error(ran.problem);
 let calls=0;
 await page.route('**/api/connectors/research/node-scene',route=>{calls++;return route.fulfill({json:{spec:{...ran.value,program:ran.program},memoryRecordIds:[],evidence:[],execution:{route:'codex:fixture',effort:'low',runs:1}}});});
 await page.goto('/dashboard/neural-map');
 const build=page.getByRole('region',{name:'Build',exact:true});
 await build.getByLabel('What should the nodes build?').fill('A three-legged stool');
 await build.getByRole('button',{name:'Build',exact:true}).click();await build.getByRole('button',{name:'Build scene',exact:true}).click();
 const outliner=build.getByTestId('scene-composer-outliner');
 await expect(outliner.getByRole('button',{name:/Scene parts · 1 construct/})).toBeVisible({timeout:30000});expect(calls).toBe(1);
 await outliner.getByRole('button',{name:/Scene parts/}).click();
 const values=outliner.getByRole('region',{name:'Adjustable values of this construct'});
 const parts=outliner.getByRole('list',{name:'Parts and lines'});
 await expect(values).toBeVisible();
 await expect(values.getByRole('slider',{name:/Legs/})).toHaveValue('3');
 await expect(values.getByRole('slider',{name:/Height/})).toHaveAttribute('aria-valuetext','45 cm');
 await expect(parts.getByText('Leg 3',{exact:true})).toBeVisible();await expect(parts.getByText('Leg 4',{exact:true})).toHaveCount(0);
 await values.scrollIntoViewIfNeeded();await page.waitForTimeout(300);
 await values.screenshot({path:'/private/tmp/claude-501/ge-script-params-before.png'});

 // One step right on Legs: the script runs again and draws a fourth leg; nothing is sent to the model.
 await values.getByRole('slider',{name:/Legs/}).focus();await page.keyboard.press('ArrowRight');
 await expect(parts.getByText('Leg 4',{exact:true})).toBeVisible({timeout:5000});
 await expect(values.getByRole('slider',{name:/Legs/})).toHaveValue('4');
 // A toggle applies at once.
 await values.getByRole('checkbox',{name:'Backrest'}).check();
 await expect(parts.getByText('Backrest',{exact:true})).toBeVisible();
 expect(calls,'adjusting never calls the model').toBe(1);
 await values.screenshot({path:'/private/tmp/claude-501/ge-script-params-after.png'});

 // Undo takes back the toggle, then the leg; the sliders follow the scene.
 await outliner.getByRole('button',{name:'Undo scene edit'}).click();
 await expect(parts.getByText('Backrest',{exact:true})).toHaveCount(0);await expect(values.getByRole('checkbox',{name:'Backrest'})).not.toBeChecked();
 await outliner.getByRole('button',{name:'Undo scene edit'}).click();
 await expect(parts.getByText('Leg 4',{exact:true})).toHaveCount(0);await expect(values.getByRole('slider',{name:/Legs/})).toHaveValue('3');
 await outliner.getByRole('button',{name:'Redo scene edit'}).click();
 await expect(parts.getByText('Leg 4',{exact:true})).toBeVisible();
 // Back to the model's values: one more edit, not a loss of the undo history.
 await values.getByRole('button',{name:'Model’s values'}).click();
 await expect(parts.getByText('Leg 4',{exact:true})).toHaveCount(0);await expect(values.getByRole('button',{name:'Model’s values'})).toHaveCount(0);
 await outliner.getByRole('button',{name:'Undo scene edit'}).click();await expect(parts.getByText('Leg 4',{exact:true})).toBeVisible();

 // Save and reopen: the construct keeps its script and the adjusted value.
 const save=build.getByRole('button',{name:'Save to Unified Memory',exact:true});await expect(save).toBeEnabled();await save.click();
 await expect(build.getByText('Saved to Unified Memory. Available in saved constructs.')).toBeVisible({timeout:45000});
 await page.reload();
 await build.getByRole('button',{name:/Examples & saved constructs/}).click();
 await build.getByRole('tab',{name:/^Saved/}).click();
 await build.getByRole('tabpanel',{name:/^Saved/}).getByRole('button',{name:/Stool/}).first().click();
 await expect(outliner.getByRole('button',{name:/Scene parts · 1 construct/})).toBeVisible({timeout:30000});
 await outliner.getByRole('button',{name:/Scene parts/}).click();
 await expect(values.getByRole('slider',{name:/Legs/})).toHaveValue('4');
 await expect(parts.getByText('Leg 4',{exact:true})).toBeVisible();
 expect(calls).toBe(1);
});
