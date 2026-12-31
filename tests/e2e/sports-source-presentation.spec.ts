import {test,expect} from '@playwright/test';
test('fallback sports detail labels league context, suppresses a 50/50 baseline and preserves starter uncertainty',async({page},info)=>{
  await page.route('**/api/**',route=>route.fulfill({json:{match:{id:'fixture',name:'Fixture game',status:'FINAL',statusDetail:'Final',venue:'Fixture stadium',league:'NFL',home:{id:'home',name:'Home team',score:'27'},away:{id:'away',name:'Away team',score:'24'}},fallback:true,probability:50,probabilityModel:{source:'baseline',home:50,away:50,detail:'No source data.'},stats:[],rosters:{home:[{id:'1',name:'Synthetic starter',position:'FW',starter:true},{id:'2',name:'Synthetic reserve',position:'MF',starter:false},{id:'3',name:'Synthetic unknown',position:'DF'}],away:[]},news:[{headline:'Unlinked league headline',description:'Synthetic league context, not event reporting.',byline:'Fixture',links:{web:{href:'https://example.test/league'}}}],scoringEvents:[]}}));
  await page.setViewportSize({width:1180,height:850});await page.goto('/tests/e2e/fixtures/sports-dialog.html');
  await expect(page.getByText('No win probability available',{exact:true})).toBeVisible();
  await expect(page.getByText('Win Probability Model',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('There is no summary of this match now. The headlines below are about the league, not about this match.');
  await page.getByRole('button',{name:'Roster',exact:true}).click();
  await expect(page.getByText('Provider-reported starter',{exact:true})).toBeVisible();await expect(page.getByText('Provider-reported non-starter',{exact:true})).toBeVisible();await expect(page.getByText('Starting status not supplied',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'League news',exact:true}).click();await expect(page.getByText('League headlines, not linked to this game',{exact:false})).toBeVisible();
  await page.screenshot({path:info.outputPath('sports-fallback-provenance.png')});
});
