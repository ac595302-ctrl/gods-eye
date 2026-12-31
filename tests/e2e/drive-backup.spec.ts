import {test,expect,type Page} from '@playwright/test';

// Synthetic: the Drive backup server is mocked. Real Drive is exercised by tests/driveBackup.test.ts (fake Drive) and the native check.
const hour=3600_000;
function base(now:number){return {oauthConfigured:true,startUrl:'/auth/google/start?purpose=drive-backup',connected:false,account:null,scopeGranted:false,recoveryKeyReady:false,recoveryKeyCreatedAt:null,settings:{autoSync:true,intervalHours:24,idleMinutes:15,keep:3},lastSuccessAt:null,nextDueAt:null,lastActivityAt:now,idleSource:'computer',job:null,backups:null,backupsCheckedAt:null,backupsError:null,attempts:[],restoreChecks:[],databaseBytes:1_152_344_064,coverage:'Canonical Memory/Intel database, source text, article revisions, objects, relationships, identity history and retained Reader analysis.'};}
async function mock(page:Page){
  const now=Date.now();const calls:{path:string;body:any}[]=[];let state:any=base(now);
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(!url.pathname.startsWith('/api/integrations/drive-backup'))return route.fulfill({json:{items:[],articles:[],sources:[],engines:[],providers:[],keys:[],conversations:[]}});
    const path=url.pathname.replace('/api/integrations/drive-backup','');const body=route.request().postDataJSON?.()??null;calls.push({path,body});
    if(path==='/status')return route.fulfill({json:state});
    if(path==='/setup'){state={...state,recoveryKeyReady:true,recoveryKeyCreatedAt:now};return route.fulfill({json:{created:true,recoveryKey:'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567'}});}
    if(path==='/run'){state={...state,job:{kind:'backup',trigger:'manual',startedAt:now-95_000,phase:'uploading',bytes:212*1024**2}};return route.fulfill({status:202,json:{started:true}});}
    if(path==='/settings'){state={...state,settings:{...state.settings,...body}};return route.fulfill({json:{settings:state.settings}});}
    if(path==='/restore-check'){state={...state,job:{kind:'restore-check',trigger:'manual',startedAt:now-20_000,phase:'downloading',bytes:180*1024**2,expectedBytes:412*1024**2,fileId:body.fileId}};return route.fulfill({status:202,json:{started:true}});}
    if(path==='/recovery-key')return route.fulfill({json:{recoveryKey:'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567'}});
    return route.fulfill({json:{ok:true}});
  });
  return {calls,set:(next:any)=>{state={...state,...next};},now};
}
async function openDrive(page:Page){await page.goto('/dashboard/flash-wire');await page.getByRole('tab',{name:/Google Drive/}).click();}

test('Drive backup: connect, recovery key, first backup, list, restore check and schedule',async({page},info)=>{
  await page.setViewportSize({width:1500,height:980});const api=await mock(page);await openDrive(page);
  await expect(page.getByRole('heading',{name:'Back up Unified Memory to Google Drive'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Connect Google Drive'})).toBeVisible();
  await page.screenshot({path:info.outputPath('synthetic-drive-connect.png')});

  api.set({connected:true,account:'owner@example.test',scopeGranted:true});
  await page.evaluate(()=>window.postMessage({type:'DRIVE_BACKUP_AUTH_SUCCESS'},window.location.origin));
  await page.getByRole('button',{name:'Create recovery key'}).click();
  await expect(page.getByLabel('Recovery key',{exact:true})).toHaveText('ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567');
  const start=page.getByRole('button',{name:'Start the first backup'});
  await expect(start).toBeDisabled();
  await page.screenshot({path:info.outputPath('synthetic-drive-recovery-key.png')});
  await page.getByLabel('I saved my recovery key').check();await start.click();
  await expect(page.getByRole('heading',{name:'Backing up…'})).toBeVisible();
  await expect(page.locator('.drive-hero')).toContainText('Encrypting and uploading · 212 MB sent');
  await expect(page.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow',/./);
  await page.screenshot({path:info.outputPath('synthetic-drive-uploading.png')});

  const done=api.now-40*60_000,older=api.now-26*hour;
  api.set({job:null,lastSuccessAt:done,nextDueAt:api.now+23*hour,backups:[{id:'file-new-000001',name:'b',bytes:412*1024**2,md5:'x',createdAt:new Date(done).toISOString(),databaseBytes:1_152_344_064},{id:'file-old-000001',name:'a',bytes:409*1024**2,md5:'y',createdAt:new Date(older).toISOString(),databaseBytes:1_140_000_000}],backupsCheckedAt:api.now,
    attempts:[{at:done,trigger:'manual',outcome:'succeeded',message:'Backed up 1.07 GB of Memory as 412 MB; Drive’s checksum matches.',fileId:'file-new-000001',bytes:412*1024**2,databaseBytes:1_152_344_064,durationMs:180_000},{at:older-hour,trigger:'automatic',outcome:'failed',message:'Google Drive is full. Free space in Drive or keep fewer backups, then retry.'}],
    restoreChecks:[{at:api.now-10*60_000,fileId:'file-old-000001',outcome:'passed',message:'Opened and checked: 41,250 records, 96,410 links, 18,022 article revisions, 12 originals. Your live profile was not changed.'}]});
  await expect(page.getByRole('heading',{name:/Backed up 40 min ago/})).toBeVisible({timeout:5000});
  await expect(page.locator('.drive-hero')).toContainText('sent · Drive’s checksum matched');
  await expect(page.locator('.drive-next')).toContainText('once this computer has been idle for 15 minutes');
  await expect(page.locator('.drive-backup-list > li')).toHaveCount(2);
  await expect(page.locator('.drive-check-result')).toContainText('Restore check passed');
  await expect(page.locator('.drive-note').first()).toContainText('Older backups go to the Drive trash');
  await page.screenshot({path:info.outputPath('synthetic-drive-backups.png')});

  await page.getByRole('switch',{name:'Automatic backup'}).click();
  await expect.poll(()=>api.calls.filter(call=>call.path==='/settings').at(-1)?.body).toEqual({autoSync:false});
  await expect(page.locator('.drive-next')).toHaveText('Automatic backup is off.');
  await expect(page.getByLabel('How often')).toBeDisabled();
  await page.getByRole('switch',{name:'Automatic backup'}).click();
  await page.getByLabel('Keep in Drive').selectOption('5');
  await expect.poll(()=>api.calls.filter(call=>call.path==='/settings').at(-1)?.body).toEqual({keep:5});

  await page.locator('.drive-backup-list > li').first().getByRole('button',{name:'Check restore'}).click();
  await expect.poll(()=>api.calls.find(call=>call.path==='/restore-check')?.body).toEqual({fileId:'file-new-000001'});
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow','44');
  await page.screenshot({path:info.outputPath('synthetic-drive-restore-check.png')});

  await page.setViewportSize({width:760,height:980});
  await expect.poll(()=>page.locator('.drive-backup').evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('synthetic-drive-narrow.png'),fullPage:true});
});

test('Drive backup explains a missing Google sign-in setup',async({page})=>{
  const api=await mock(page);api.set({oauthConfigured:false});await openDrive(page);
  await expect(page.getByRole('heading',{name:'Google sign-in isn’t set up'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Open connection keys'})).toBeVisible();
});
