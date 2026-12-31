import {expect,type Page} from '@playwright/test';

/** Shared Memory seeding for browser checks (research benchmark gap 10, 7 Dec 2026). SYNTHETIC records on the isolated test
 * server only: every helper writes through the app's own routes, never into a store file, and never to an operator profile.
 * Use sourced notes when a route refuses records without a live source (handoff, thesis and investigation reads); plain
 * entities and links are enough for map and record views. */
export type SeededRecord={id:string;displayLabel:string;metadata?:Record<string,unknown>};

/** Records with a live source behind them, made the way the app makes them: Notepad's Save to Memory. */
export async function seedSourcedNotes(page:Page,notes:ReadonlyArray<{title:string;body:string}>):Promise<SeededRecord[]>{
 await page.goto('/dashboard/notepad');
 const made:SeededRecord[]=[];
 for(const note of notes){
  await page.locator('.notepad-rail').getByRole('button',{name:'Note',exact:true}).click();
  await page.getByPlaceholder('Note title').fill(note.title);
  await page.getByPlaceholder(/Write here, or paste/).fill(note.body);
  await page.getByRole('button',{name:'Save to Memory',exact:true}).click();
  await expect(page.getByText('Saved to Unified Memory as a note.')).toBeVisible({timeout:30000});
  let found:SeededRecord|undefined;
  await expect.poll(async()=>{
   const response=await page.request.get('/api/world-memory/objects?'+new URLSearchParams({query:note.title,limit:'10'}));
   found=((await response.json()).objects||[]).find((object:SeededRecord)=>object.displayLabel===note.title);
   return Boolean(found);
  },{timeout:30000}).toBe(true);
  made.push(found!);
 }
 return made;
}

/** People, organizations, places and other records without a source (internal, like the app's own extracted records). */
export async function seedRecords(page:Page,records:ReadonlyArray<{kind?:string;subtype:string;displayLabel:string;metadata?:Record<string,unknown>}>):Promise<SeededRecord[]>{
 const made:SeededRecord[]=[];
 for(const record of records){
  const response=await page.request.post('/api/world-memory/objects',{data:{kind:record.kind||'entity',sensitivity:'internal',...record}});
  expect(response.ok(),await response.text()).toBe(true);
  made.push((await response.json()).object);
 }
 return made;
}

/** Recorded links between seeded records, as asserted relations. */
export async function seedLinks(page:Page,links:ReadonlyArray<{from:string;to:string;relationType:string;label?:string}>):Promise<void>{
 for(const link of links){
  const response=await page.request.post('/api/world-memory/relations',{data:{sourceObjectId:link.from,targetObjectId:link.to,relationType:link.relationType,...(link.label?{label:link.label}:{}),confidence:.8,epistemicStatus:'asserted'}});
  expect(response.ok(),await response.text()).toBe(true);
 }
}

/** Removes seeded records (soft delete through the app's route), so a shared fixture store stays as other specs expect. */
export async function removeSeeded(page:Page,records:ReadonlyArray<{id:string}>):Promise<void>{
 for(const record of records)await page.request.delete('/api/world-memory/objects/'+encodeURIComponent(record.id));
}
