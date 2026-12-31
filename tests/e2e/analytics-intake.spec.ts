import {test,expect} from '@playwright/test';
const csv='Organization,Region,Signal\nHarbor North,Europe,Port delays reported\nStrait Logistics,Taiwan,Shipping routes reviewed\nCanal Research,Egypt,Retained transit notes\nHarbor North,Europe,Second source row';
test('actual source workbench maps exact source fields, reviews decisions and admits an isolated connected record set',async({page},info)=>{
 await page.setViewportSize({width:1500,height:950});await page.goto('/tests/e2e/fixtures/analytics-intake.html');
 await page.locator('input[type=file]').setInputFiles({name:'synthetic-port-notes.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
 await expect(page.locator('.analytics-workbench')).toContainText('Ready to prepare');
 await expect(page.getByRole('cell',{name:'Harbor North',exact:true})).toHaveCount(2);
 await expect(page.getByRole('button',{name:'Analytics model and reasoning'})).toBeVisible();
 await page.getByRole('button',{name:'Prepare',exact:true}).click();
 await page.getByRole('button',{name:'Preview proposed identities'}).click();
 await expect(page.getByRole('heading',{name:'Review source evidence'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Harbor North',exact:true})).toBeVisible();
 await expect(page.locator('.is-quoted-value')).toHaveText('Harbor North');
 await page.getByRole('button',{name:'Accept as new',exact:true}).click();
 await page.getByRole('button',{name:/Strait Logistics organization · proposed/}).click();await page.getByRole('button',{name:'Hold',exact:true}).click();
 await page.getByRole('button',{name:/Canal Research organization · proposed/}).click();await page.getByRole('button',{name:'Reject',exact:true}).click();
 await page.getByRole('button',{name:'Review Memory impact',exact:true}).click();
 await expect(page.getByText('1 accepted · 1 held · 1 rejected',{exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('analytics-source-workbench-reviewed-synthetic.png')});
 await page.getByRole('button',{name:'Add accepted records to Memory'}).click();await expect(page.getByRole('heading',{name:'1 record added'})).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'1 record added'})).toBeVisible();
 for(const width of [1100,740,520]){await page.setViewportSize({width,height:760});await page.getByRole('button',{name:/Review/}).first().click();await expect(page.getByRole('button',{name:'Inspect in Neural Map'})).toBeVisible();if(width<760){await page.getByRole('button',{name:'Source',exact:true}).click();expect(await page.locator('.analytics-workbench').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);}await page.screenshot({path:info.outputPath(`analytics-intake-${width}-synthetic.png`)});}
});
test('a dated event written with a month name shows its written and resolved day before admission',async({page},info)=>{
 await page.setViewportSize({width:1500,height:950});await page.goto('/tests/e2e/fixtures/analytics-intake.html');
 await page.locator('input[type=file]').setInputFiles({name:'synthetic-written-date.txt',mimeType:'text/plain',buffer:Buffer.from('Harbor desk notes\nOn Wednesday, 4 March 2026 Harbor North announced a port closure.\n')});
 await expect(page.locator('.analytics-workbench')).toContainText('Ready to prepare');
 await page.getByRole('checkbox',{name:/^Select .+ for Codex$/}).first().check();await page.getByRole('button',{name:'Propose records from selection'}).click();
 await expect(page.getByRole('heading',{name:'port closure',exact:true})).toBeVisible();
 const review=page.getByRole('complementary',{name:'Source evidence review'});
 await expect(review.getByText('event · needs a decision',{exact:true})).toBeVisible();
 await expect(review.getByText('Subject: Harbor North · Event date stated in source: “Wednesday, 4 March 2026”, read as 2026-03-04',{exact:true})).toBeVisible();
 await expect(review.getByRole('button',{name:'Show quoted source location'})).toContainText('synthetic-written-date.txt');
 await page.screenshot({path:info.outputPath('actual-written-event-date-synthetic.png')});
 await review.getByRole('button',{name:'Accept as new',exact:true}).click();await review.getByRole('button',{name:'Review Memory impact',exact:true}).click();
 await expect(review.getByText('1 accepted · 0 held · 0 rejected',{exact:true})).toBeVisible();
 await expect(review.getByText(/^Creates 1 new record and attaches this source to 0 existing identities,/)).toBeVisible();
 await review.getByRole('button',{name:'Add accepted records to Memory'}).click();await expect(review.getByRole('heading',{name:'1 record added'})).toBeVisible();
});
test('Codex selection uses retained units and can stop without losing local extraction',async({page})=>{
 await page.goto('/tests/e2e/fixtures/analytics-intake.html');await page.locator('input[type=file]').setInputFiles({name:'synthetic-native-input.csv',mimeType:'text/csv',buffer:Buffer.from('Organization,Context\nFixture Alpha,Native source test\nFixture Beta,Native cancellation test')});
 await page.getByRole('checkbox',{name:/^Select .+ for Codex$/}).first().check();await expect(page.getByRole('button',{name:'Propose records from selection'})).toBeEnabled();await page.getByRole('button',{name:'Propose records from selection'}).click();await expect(page.getByRole('button',{name:'Stop and keep the work'})).toBeVisible();await page.getByRole('button',{name:'Stop and keep the work'}).click();
 await expect(page.getByRole('cell',{name:'Fixture Alpha',exact:true})).toBeVisible();await expect(page.getByText('Stopped. Original and completed local work retained.')).toBeVisible();
 await page.getByRole('button',{name:'Propose records from selection'}).click();await expect(page.getByRole('heading',{name:'Fixture Alpha',exact:true})).toBeVisible();
});

test('source management withdraws Memory contribution, retains its original, downloads and removes it explicitly',async({page},info)=>{
 await page.goto('/tests/e2e/fixtures/analytics-intake.html');await page.locator('input[type=file]').setInputFiles({name:'synthetic-withdrawal.csv',mimeType:'text/csv',buffer:Buffer.from('Organization\nWithdrawal Fixture')});await expect(page.locator('.analytics-workbench')).toContainText('Ready to prepare');await page.getByRole('button',{name:'Prepare',exact:true}).click();await page.getByRole('button',{name:'Preview proposed identities'}).click();await page.getByRole('button',{name:'Accept as new',exact:true}).click();await page.getByRole('button',{name:'Review Memory impact',exact:true}).click();await page.getByRole('button',{name:'Add accepted records to Memory'}).click();await expect(page.getByRole('heading',{name:'1 record added'})).toBeVisible();
 await page.getByLabel('Manage source').click();await page.getByRole('button',{name:'Withdraw from Memory',exact:true}).click();await expect(page.getByRole('alertdialog',{name:'Withdraw source'})).toContainText('Records that other sources also support stay');await page.getByRole('button',{name:'Withdraw source',exact:true}).click();await expect(page.getByRole('heading',{name:'Withdrawn · 1 record added'})).toBeVisible();await expect(page.getByRole('button',{name:'Inspect in Neural Map'})).toBeHidden();
 await page.getByLabel('Manage source').click();await page.getByLabel('Manage source').click();const download=page.waitForEvent('download');await page.getByRole('link',{name:'Download original'}).click();expect((await download).suggestedFilename()).toBe('synthetic-withdrawal.csv');await page.screenshot({path:info.outputPath('analytics-withdrawn-source-actual-component.png')});
 await page.getByRole('button',{name:'Remove source'}).click();await page.getByRole('alertdialog',{name:'Remove source'}).getByRole('button',{name:'Remove source',exact:true}).click();await expect(page.getByRole('heading',{name:'Your sources'})).toBeVisible();await expect(page.getByRole('button',{name:'Open synthetic-withdrawal.csv'})).toHaveCount(0);
});

test('explicit Codex selection survives source paging and preparation profiles retained fields',async({page},info)=>{
 await page.setViewportSize({width:1500,height:950});await page.goto('/tests/e2e/fixtures/analytics-intake.html');await page.locator('input[type=file]').setInputFiles({name:'source-quality.csv',mimeType:'text/csv',buffer:Buffer.from('Organization,Region,Amount\n'+Array.from({length:43},(_,i)=>`${i===9?'':i%2?'Harbor North':'Strait Logistics'},${i%2?'Europe':'Asia'},${i}`).join('\n'))});
 await expect(page.locator('.analytics-selection-summary')).toContainText('0 selected');await expect(page.getByRole('button',{name:'Propose records from selection'})).toBeHidden();await page.getByRole('checkbox',{name:'Select Record 2 for Codex',exact:true}).check();await page.getByRole('button',{name:'Next source units'}).click();await page.getByRole('checkbox',{name:'Select Record 27 for Codex',exact:true}).check();await expect(page.locator('.analytics-selection-summary')).toContainText('2 selected');await page.getByRole('button',{name:'Previous source units'}).click();await expect(page.getByRole('checkbox',{name:'Select Record 2 for Codex',exact:true})).toBeChecked();await page.getByRole('button',{name:'Prepare',exact:true}).click();await page.locator('[aria-label="Source field profile"] summary').click();await expect(page.locator('[aria-label="Source field profile"]')).toContainText('43 of 43 records');await expect(page.locator('[aria-label="Source field profile"]')).toContainText('1 blank');await page.screenshot({path:info.outputPath('analytics-field-profile-explicit-selection.png')});await page.getByRole('button',{name:'Clear selection'}).click();await expect(page.locator('.analytics-selection-summary')).toContainText('0 selected');
});
