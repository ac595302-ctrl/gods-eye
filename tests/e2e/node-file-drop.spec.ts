import {test,expect,type Locator,type Page} from '@playwright/test';
import {openBuild} from './helpers/neuralMapBar';

// F-449: every file that the paperclip takes can also be dropped on Build (the box, the open island or its closed bar).
// Synthetic files only.
const scene={version:1,title:'Dropped stool',summary:'A small synthetic stool.',space:'object',basis:{kind:'illustration',note:'Synthetic fixture.'},groups:[{id:'g',label:'G'}],
 parts:[{id:'seat',label:'Seat',group:'g',shape:'box',size:[1,.1,1],at:[0,1,0],count:400,details:[]},{id:'leg',label:'Leg',group:'g',shape:'box',size:[.1,1,.1],at:[0,.5,0],count:200,details:[]}],points:[],links:[],arrangements:[{id:'a',label:'A',description:'x',axes:[{label:'m'}],layout:'as-built'}]};

/** One real drag over an element: enter, over, drop. Answers whether the page accepted each step. */
const dropOn=(target:Locator,files:{name:string;type:string;text?:string;bytes?:number[]}[])=>target.evaluate(async(element,list)=>{
 const data=new DataTransfer();for(const item of list)data.items.add(new File([item.bytes?new Uint8Array(item.bytes):item.text||''],item.name,{type:item.type}));
 const send=(type:string)=>{const event=new DragEvent(type,{dataTransfer:data,bubbles:true,cancelable:true});element.dispatchEvent(event);return event.defaultPrevented;};
 const enter=send('dragenter'),over=send('dragover');await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
 return {enter,over,held:Boolean(element.closest('.node-studio')?.hasAttribute('data-dropping')),drop:send('drop')};
},files);
const openMap=async(page:Page)=>{
 await page.goto('/');await page.getByRole('button',{name:'INITIATE'}).click();await page.keyboard.press('Enter');await page.getByText('Neural Map',{exact:true}).first().click();
 const build=page.getByRole('region',{name:'Build',exact:true});await expect(build.getByLabel('What should the nodes build?')).toBeVisible({timeout:40000});return build;
};
test('a scene, a table, a model and a text file dropped on Build do what the paperclip does; other files say why not',async({page},info)=>{
 test.setTimeout(150000);await page.setViewportSize({width:1440,height:900});
 const build=await openMap(page);await openBuild(page);const prompt=build.getByLabel('What should the nodes build?');

 // The scene file on the box itself: the case that did nothing before.
 expect(await dropOn(prompt,[{name:'stool.json',type:'application/json',text:JSON.stringify(scene)}])).toEqual({enter:true,over:true,held:true,drop:true});
 await expect(build.locator('header>p')).toHaveText('Dropped stool',{timeout:30000});
 await expect(build).not.toHaveAttribute('data-dropping','true');
 await expect(build.locator('.node-build-count')).toContainText('nodes');
 await page.screenshot({path:info.outputPath('dropped-scene.png')});

 // On the island beside the box: a table, then a model file, then plain text.
 await dropOn(build.locator('header').first(),[{name:'cities.csv',type:'text/csv',text:'city,lat,lon,people\nAva,10,20,300\nBel,12,24,500\nCor,14,28,800\n'}]);
 await expect(build.getByRole('button',{name:'Remove cities.csv'})).toBeVisible({timeout:20000});
 await dropOn(build.locator('.node-build-foot'),[{name:'tetra.obj',type:'',text:'v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n'}]);
 await expect(build.locator('header>p')).toContainText('tetra',{timeout:30000});
 // The model took the scene's place: Scene parts no longer speaks about the stool, and one Undo brings it back.
 await expect(build.getByText('1 construct')).toHaveCount(0);
 await build.getByRole('button',{name:/^Undo/}).first().click();
 await expect(build.locator('header>p')).toHaveText('Dropped stool',{timeout:30000});
 await dropOn(prompt,[{name:'notes.txt',type:'text/plain',text:'The lighthouse is 40 m tall.'},{name:'second.txt',type:'text/plain',text:'x'}]);
 await expect(build.getByText('Build reads one file at a time: notes.txt was used.')).toBeVisible();

 // A file Build cannot read gets one plain sentence and is not attached.
 await dropOn(prompt,[{name:'paper.pdf',type:'application/pdf',text:'%PDF-1.7 not text'}]);
 await expect(build.getByRole('alert')).toContainText('Build can\'t use paper.pdf.');
 await expect(build.getByRole('button',{name:'Remove paper.pdf'})).toHaveCount(0);
 await page.screenshot({path:info.outputPath('refused-file.png')});
 await dropOn(prompt,[{name:'archive.dat',type:'',bytes:[80,75,3,4,0,0,0,0]}]);
 await expect(build.getByRole('alert')).toContainText('Build can\'t use archive.dat.');
 await dropOn(prompt,[{name:'nothing.txt',type:'text/plain',text:''}]);
 await expect(build.getByRole('alert')).toHaveText('nothing.txt is empty.');

 // A drag of text is not a file: the box keeps its own handling.
 expect(await prompt.evaluate(element=>{const data=new DataTransfer();data.setData('text/plain','words');const event=new DragEvent('dragover',{dataTransfer:data,bubbles:true,cancelable:true});element.dispatchEvent(event);return event.defaultPrevented;})).toBe(false);

 // On the closed bar: it opens and takes the file.
 await build.getByRole('button',{name:'Collapse Build'}).click();
 const bar=build.locator('.node-build-island');await expect(bar).toBeVisible();
 await dropOn(bar,[{name:'stool.json',type:'application/json',text:JSON.stringify({...scene,title:'Stool from the bar'})}]);
 await expect(build.locator('header>p')).toHaveText('Stool from the bar',{timeout:30000});
});
