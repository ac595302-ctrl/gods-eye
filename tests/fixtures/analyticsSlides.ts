import {zip} from './researchFiles';
/** Positioned synthetic slide and embedded local media, never operator material. */
export function layoutDeck(image?:Buffer){return zip({
'ppt/presentation.xml':'<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="s1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>',
'ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="s1" Target="slides/slide1.xml"/></Relationships>',
'ppt/slides/slide1.xml':'<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="102B40"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:sp><p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8000000" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="3000" b="1"><a:solidFill><a:srgbClr val="D9EDF6"/></a:solidFill></a:rPr><a:t>Harbor North · operational evidence</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:spPr><a:xfrm><a:off x="457200" y="1500000"/><a:ext cx="4500000" cy="2600000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="1800"><a:solidFill><a:srgbClr val="A7C4D7"/></a:solidFill></a:rPr><a:t>Terminal reopened after inspection. Retained source geometry and local media stay visible; this fixture is not real reporting.</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:blipFill><a:blip r:embed="image"/></p:blipFill><p:spPr><a:xfrm><a:off x="5300000" y="1500000"/><a:ext cx="3300000" cy="2500000"/></a:xfrm></p:spPr></p:pic></p:spTree></p:cSld></p:sld>',
'ppt/slides/_rels/slide1.xml.rels':'<Relationships><Relationship Id="image" Target="../media/harbor.png"/><Relationship Id="note" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
'ppt/media/harbor.png':image||Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jYXkAAAAASUVORK5CYII=','base64'),
'ppt/notesSlides/notesSlide1.xml':'<p:sp xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>Check the original port authority release before drawing a conclusion.</a:t></a:r></a:p></p:sp>'});}

export const themedDeckParts:Record<string,string>={
 'ppt/presentation.xml':'<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId r:id="s"/></p:sldIdLst><p:sldSz cx="10000000" cy="5000000"/></p:presentation>',
 'ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="s" Target="slides/slide1.xml"/></Relationships>',
 'ppt/slides/slide1.xml':'<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title" idx="2"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Retained translated briefing</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
 'ppt/slides/_rels/slide1.xml.rels':'<Relationships><Relationship Id="layout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>',
 'ppt/slideLayouts/slideLayout1.xml':'<p:sldLayout xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="title" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="1000000" y="500000"/><a:ext cx="8000000" cy="1000000"/></a:xfrm></p:spPr><p:txBody><a:p><a:pPr><a:defRPr sz="3200"><a:solidFill><a:schemeClr val="accent1"><a:tint val="50000"/></a:schemeClr></a:solidFill></a:defRPr></a:pPr><a:r><a:t>Click to edit master title</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sldLayout>',
 'ppt/slideLayouts/_rels/slideLayout1.xml.rels':'<Relationships><Relationship Id="master" Target="../slideMasters/slideMaster1.xml"/></Relationships>',
 'ppt/slideMasters/slideMaster1.xml':'<p:sldMaster xmlns:p="p" xmlns:a="a"><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg></p:cSld><p:clrMap bg1="dk2" tx1="lt1"/></p:sldMaster>',
 'ppt/slideMasters/_rels/slideMaster1.xml.rels':'<Relationships><Relationship Id="theme" Target="../theme/theme1.xml"/></Relationships>',
 'ppt/theme/theme1.xml':'<a:theme xmlns:a="a"><a:themeElements><a:clrScheme><a:dk2><a:srgbClr val="102030"/></a:dk2><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="0080C0"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
};
export function themedDeck(){return zip(themedDeckParts);}
