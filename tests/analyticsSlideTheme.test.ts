import assert from 'node:assert/strict';import {slideLayout} from '../src/features/analytics/server/intakeSlideLayout';
import {themedDeckParts} from './fixtures/analyticsSlides';
const parts={...themedDeckParts};
const entries=()=>Object.entries(parts).map(([name,text])=>({name,data:Buffer.from(text)})),html=slideLayout(entries())!;
assert.ok(html);assert.match(html,/background:#102030/);assert.match(html,/left:10%;top:10%;width:80%;height:20%/);assert.match(html,/color:#80c0e0/);assert.match(html,/font-size:4\.064cqw/);assert.match(html,/Retained translated briefing/);assert.doesNotMatch(html,/Click to edit master title/,'template prompts are styles, never source content');
parts['ppt/slides/slide1.xml']=parts['ppt/slides/slide1.xml'].replace('<p:cSld>','<p:clrMapOvr><a:overrideClrMapping bg1="lt1"/></p:clrMapOvr><p:cSld>');assert.match(slideLayout(entries())!,/background:#ffffff/,'slide override precedes master mapping');
parts['ppt/slideMasters/_rels/slideMaster1.xml.rels']='<Relationships><Relationship Id="theme" Target="https://example.test/theme.xml" TargetMode="External"/></Relationships>';const noTheme=slideLayout(entries())!;assert.doesNotMatch(noTheme,/https:\/\//);assert.match(noTheme,/Retained translated briefing/);
console.log('Local linked theme/master palette, tint, inherited placeholder position/text styling, override order and original-content retention pass.');

const masterParts={...themedDeckParts};
masterParts['ppt/slides/slide1.xml']=masterParts['ppt/slides/slide1.xml'].replace('type="title"','type="ctrTitle"');
masterParts['ppt/slideLayouts/slideLayout1.xml']=masterParts['ppt/slideLayouts/slideLayout1.xml'].replace(/<a:xfrm>.*?<\/a:xfrm>/,'').replace(/<a:pPr>.*?<\/a:pPr>/,'');
masterParts['ppt/slideMasters/slideMaster1.xml']=masterParts['ppt/slideMasters/slideMaster1.xml'].replace('<p:cSld>','<p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="2000000" y="1500000"/><a:ext cx="6000000" cy="1000000"/></a:xfrm></p:spPr></p:sp></p:spTree>').replace('</p:sldMaster>','<p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400" b="1"><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle></p:txStyles></p:sldMaster>');
const masterHtml=slideLayout(Object.entries(masterParts).map(([name,text])=>({name,data:Buffer.from(text)})))!;
assert.match(masterHtml,/left:20%;top:30%;width:60%;height:20%/,'A centered title inherits master title geometry.');assert.match(masterHtml,/font-size:5\.588cqw;color:#004060;font-weight:700/,'Master title text style and HSL luminance survive.');assert.match(masterHtml,/text-align:center/);
masterParts['ppt/slideMasters/slideMaster1.xml']=masterParts['ppt/slideMasters/slideMaster1.xml'].replace(/<p:bg>.*?<\/p:bg>/,'<p:bg><p:bgRef idx="1001"><a:schemeClr val="accent1"/></p:bgRef></p:bg>');
masterParts['ppt/theme/theme1.xml']=masterParts['ppt/theme/theme1.xml'].replace('</a:themeElements>','<a:fmtScheme><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"><a:lumMod val="50000"/><a:lumOff val="50000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements>');
assert.match(slideLayout(Object.entries(masterParts).map(([name,text])=>({name,data:Buffer.from(text)})))!,/background:#60caff/,'Referenced background fill resolves its placeholder color before ordered luminance transforms.');

for(const emptyBackground of ['<p:bgRef idx="0"/>','<p:bgRef idx="1000"/>','<p:bgPr><a:noFill/></p:bgPr>']){const noFill={...masterParts,'ppt/slides/slide1.xml':masterParts['ppt/slides/slide1.xml'].replace('<p:cSld>','<p:cSld><p:bg>'+emptyBackground+'</p:bg>')};assert.match(slideLayout(Object.entries(noFill).map(([name,text])=>({name,data:Buffer.from(text)})))!,/background:transparent/,'Explicit no-fill must not inherit the master background.');}
