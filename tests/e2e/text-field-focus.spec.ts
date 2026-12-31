import {test,expect} from '@playwright/test';
// Owner rule: text fields and composers keep their idle look when clicked. For each visible text field on the main
// routes, the field and its nearest bordered wrapper keep the same outline, border colour, glow and background on focus.
const ROUTES=['/dashboard','/dashboard/neural-map','/dashboard/intel-search','/dashboard/world-map','/dashboard/global-feed','/dashboard/notepad','/dashboard/alco','/dashboard/analytics','/dashboard/echo-memos','/dashboard/report-studio'];
for(const route of ROUTES)test(`text fields keep their look on focus: ${route}`,async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:1500,height:950});
 await page.route('**/api/connectors/**',r=>r.fulfill({status:503,json:{error:'isolated'}}));
 await page.goto(route);await page.waitForTimeout(2500);
 const fields=page.locator('textarea:visible, input:visible:not([type=range],[type=checkbox],[type=radio],[type=button],[type=submit],[type=color],[type=file],[type=hidden])');
 const count=Math.min(await fields.count(),8),changed:string[]=[];
 for(let i=0;i<count;i++){
  const field=fields.nth(i);if(!(await field.isEnabled().catch(()=>false)))continue;
  const read=()=>field.evaluate(el=>{const pick=(node:Element)=>{const s=getComputedStyle(node);return [s.outlineStyle==='none'||s.outlineWidth==='0px'?'none':s.outlineStyle+s.outlineColor,s.borderTopColor,s.boxShadow,s.backgroundColor].join('|');};
   let wrap:Element|null=el.parentElement;for(let k=0;k<3&&wrap;k++){if(parseFloat(getComputedStyle(wrap).borderTopWidth)>0)break;wrap=wrap.parentElement;}
   return {self:pick(el),wrap:wrap?pick(wrap):'',name:(el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.tagName).slice(0,50)};});
  const before=await read();await field.focus();await page.mouse.move(2,2);await page.waitForTimeout(350);const after=await read();await field.blur();
  if(before.self!==after.self||before.wrap!==after.wrap)changed.push(`${before.name}: ${before.self} ${before.wrap} -> ${after.self} ${after.wrap}`);
 }
 expect(changed,changed.join('\n')).toEqual([]);
});
