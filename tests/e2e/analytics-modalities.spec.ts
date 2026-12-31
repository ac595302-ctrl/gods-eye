import {test,expect} from '@playwright/test';
import {jsPDF} from 'jspdf';
import {readFileSync} from 'node:fs';
import {zip} from '../fixtures/researchFiles';
const fixture='/tests/e2e/fixtures/analytics-intake.html';
test('original image, recognized wording and reviewed Memory admission remain distinct',async({page},info)=>{
 await page.setViewportSize({width:1500,height:950});await page.goto(fixture);
 const image=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=700;const c=canvas.getContext('2d')!;c.fillStyle='#eef1f5';c.fillRect(0,0,1000,700);c.fillStyle='#18334d';c.font='bold 48px sans-serif';c.fillText('Harbor Example',70,110);c.font='26px sans-serif';c.fillText('Research source · synthetic image fixture',70,175);c.fillStyle='#376c8e';c.fillRect(70,240,860,260);c.fillStyle='#ffffff';c.font='40px sans-serif';c.fillText('Original image stays in view',120,380);c.fillStyle='#18334d';c.font='24px sans-serif';c.fillText('Compare recognized text before adding records.',70,570);return canvas.toDataURL('image/png').split(',')[1];});
 await page.locator('input[type=file]').setInputFiles({name:'harbor-source.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
 await expect(page.getByRole('img',{name:'Original image: harbor-source.png',exact:true})).toBeVisible();await page.getByRole('button',{name:'Read image with Codex',exact:true}).click();
 await expect(page.getByRole('button',{name:'Text is read',exact:true})).toBeVisible();await page.getByRole('button',{name:'Extracted text',exact:true}).click();
 await expect(page.getByText('Codex-recognized · compare with original',{exact:true})).toBeVisible();await page.getByRole('checkbox',{name:/^Select .+ for Codex$/}).first().check();await page.getByRole('button',{name:'Propose records from selection'}).click();
 await expect(page.getByRole('heading',{name:'Harbor Example',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Recognized text · check original'})).toBeVisible();
 await page.screenshot({path:info.outputPath('analytics-image-review-synthetic.png')});
 await page.getByRole('button',{name:'Accept as new',exact:true}).click();await page.getByRole('button',{name:'Review Memory impact'}).click();await page.getByRole('button',{name:'Add accepted records to Memory'}).click();await expect(page.getByRole('heading',{name:'1 record added'})).toBeVisible();
 await page.reload();await expect(page.getByRole('heading',{name:'1 record added'})).toBeVisible();
});
test('scanned PDF has no fabricated local text and can recognize a selected original page',async({page})=>{
 await page.goto(fixture);const pdf=new jsPDF();pdf.addImage(readFileSync('public/assets/world-map/natural-earth-relief.jpg'),'JPEG',20,20,100,100);
 await page.locator('input[type=file]').setInputFiles({name:'scanned.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf.output('arraybuffer'))});await expect(page.locator('.analytics-source-title')).toContainText('0 passages');await expect(page.getByRole('img',{name:'Original PDF page 1',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Prepare',exact:true}).click();await page.getByRole('button',{name:'Read page 1 with Codex'}).click();await expect(page.getByRole('button',{name:'Text is read'})).toBeVisible();await page.getByRole('button',{name:'Extracted text',exact:true}).click();await expect(page.getByText('Codex-recognized · compare with original',{exact:true})).toBeVisible();
});
test('Office source keeps its extracted projection clearly labeled and inert',async({page})=>{
 await page.goto(fixture);await page.locator('input[type=file]').setInputFiles({name:'research.docx',mimeType:'application/octet-stream',buffer:zip({'word/document.xml':'<w:document xmlns:w="w"><w:p><w:r><w:t>Harbor Example retained Word document.</w:t></w:r></w:p></w:document>'})});
 await page.getByRole('button',{name:'Extracted text',exact:true}).click();await expect(page.locator('.analytics-text-units pre')).toContainText('Harbor Example retained Word document.');await expect(page.getByText('Document · paragraph 1',{exact:true})).toBeVisible();await expect(page.locator('.analytics-original-viewer footer')).toContainText('Cached formulas are not recalculated');
});

test('download-link import keeps provenance and returns focus when cancelled',async({page})=>{
 await page.goto(fixture);await page.getByRole('button',{name:'Sources',exact:true}).click();const open=page.getByRole('button',{name:'Import a download link',exact:true});await open.click();await expect(page.getByRole('dialog',{name:'Import download link'})).toBeVisible();await page.keyboard.press('Escape');await expect(open).toBeFocused();await open.click();await page.getByRole('textbox',{name:'Download URL',exact:true}).fill('https://example.com/research.csv');await page.getByRole('textbox',{name:'File name Optional',exact:true}).fill('linked-source.csv');await page.getByRole('button',{name:'Import file',exact:true}).click();await expect(page.getByRole('cell',{name:'Harbor Example',exact:true})).toBeVisible();await expect(page.locator('.analytics-source-title')).toContainText('example.com');
});

test('reading a later PDF page selects its new recognized passage rather than earlier source text',async({page})=>{
 await page.goto(fixture);const pdf=new jsPDF();for(let n=1;n<=30;n++){if(n>1)pdf.addPage();pdf.text('Retained original page '+n,20,20);}await page.locator('input[type=file]').setInputFiles({name:'later-page.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf.output('arraybuffer'))});await expect(page.locator('.analytics-source-title')).toContainText('30 passages');await page.getByRole('spinbutton',{name:'Go to PDF page'}).fill('30');await page.getByRole('button',{name:'Prepare',exact:true}).click();await page.getByRole('button',{name:'Read page 30 with Codex'}).click();await expect(page.getByRole('button',{name:'Text is read'})).toBeVisible();await page.getByRole('button',{name:'Extracted text',exact:true}).click();await expect(page.getByRole('checkbox',{name:'Select Page 30 · recognized text for Codex',exact:true})).not.toBeChecked();await page.getByRole('checkbox',{name:'Select Page 30 · recognized text for Codex',exact:true}).check();await expect(page.getByRole('checkbox',{name:'Select Page 26 for Codex',exact:true})).not.toBeChecked();
});
