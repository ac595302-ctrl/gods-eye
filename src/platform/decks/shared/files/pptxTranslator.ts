import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { xmlChild, xmlChildren, xmlEscapeAttr, xmlEscapeText, xmlTree, type XmlSourceElement } from '../../../sheets/shared/xml';
import {
  DECK_SCHEMA,
  newDeckId,
  slidePlainText,
  type DeckDocument,
  type DeckElement,
  type DeckFidelityNote,
  type DeckHiddenItem,
  type DeckSlide,
} from '../deckModel';

/**
 * Clean-room PresentationML (.pptx) translator (F-407 C3, ECMA-376 / ISO 29500 Part 1).
 * - Writes valid widescreen (16:9) or 4:3 PowerPoint decks with titles, text boxes, bullet lists,
 *   KPI metric callouts, native DrawingML tables (<a:tbl>), speaker notes (notesSlideN.xml),
 *   and `GodsEyeDocumentId` in `docProps/custom.xml` for returning-file matching.
 * - Reads slides in presentation order, extracts speaker notes & tables, quarantines hidden/tiny/off-slide
 *   text into `hiddenContent`, and reports an honest fidelity table on every open and save.
 */

const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CUSTOM_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties';
const VT_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const SLIDE_W_16_9 = 12_192_000;
const SLIDE_H_16_9 = 6_858_000;
const SLIDE_W_4_3 = 9_144_000;
const SLIDE_H_4_3 = 6_858_000;
const dec = new TextDecoder();

function readPartText(pkg: PackageSource, name: string): string | undefined {
  const bytes = pkg.read(name) ?? pkg.read(name.replace(/^\//, ''));
  return bytes ? dec.decode(bytes) : undefined;
}

function textInside(el: XmlSourceElement | undefined): string {
  if (!el) return '';
  let out = el.text || '';
  for (const child of el.children) {
    if (child.local === 'br') out += '\n';
    else out += textInside(child);
  }
  return out;
}

function readRels(pkg: PackageSource, path: string): Map<string, { type: string; target: string }> {
  const out = new Map<string, { type: string; target: string }>();
  const text = readPartText(pkg, path);
  if (!text) return out;
  try {
    const root = xmlTree(text);
    for (const rel of xmlChildren(root, 'Relationship')) {
      const id = rel.attrs.Id;
      const target = rel.attrs.Target;
      const type = rel.attrs.Type ?? '';
      if (id && target) out.set(id, { type, target });
    }
  } catch { /* ignore malformed rels */ }
  return out;
}

function resolveTarget(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `${baseDir}/${target}`.split('/').filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function readCustomDocumentId(pkg: PackageSource): string | undefined {
  const xml = readPartText(pkg, 'docProps/custom.xml');
  if (!xml) return undefined;
  try {
    const root = xmlTree(xml);
    for (const prop of xmlChildren(root, 'property')) {
      if (prop.attrs.name === 'GodsEyeDocumentId') {
        const val = textInside(prop).trim();
        if (val) return val;
      }
    }
  } catch { /* ignore */ }
  return undefined;
}

function readCoreTitle(pkg: PackageSource): string | undefined {
  const xml = readPartText(pkg, 'docProps/core.xml');
  if (!xml) return undefined;
  try {
    const root = xmlTree(xml);
    const val = textInside(xmlChild(root, 'title')).trim();
    return val || undefined;
  } catch {
    return undefined;
  }
}

function readNotesText(pkg: PackageSource, notesPath: string): string {
  const xml = readPartText(pkg, notesPath);
  if (!xml) return '';
  try {
    const root = xmlTree(xml);
    const cSld = xmlChild(root, 'cSld');
    const spTree = xmlChild(cSld, 'spTree');
    const paras: string[] = [];
    for (const sp of xmlChildren(spTree, 'sp')) {
      const phType = xmlChild(xmlChild(xmlChild(sp, 'nvSpPr'), 'nvPr'), 'ph')?.attrs.type ?? '';
      if (phType === 'sldNum' || phType === 'sldImg') continue;
      const txBody = xmlChild(sp, 'txBody');
      for (const p of xmlChildren(txBody, 'p')) {
        const line = textInside(p).trim();
        if (line) paras.push(line);
      }
    }
    return paras.join('\n').trim();
  } catch {
    return '';
  }
}

const MAX_PPTX_SLIDES = 1000;
/** Lines that our editor holds as one: a break inside them becomes a space. */
const oneLine = (lines: readonly string[]) => lines.join(' ').replace(/\s*\n\s*/g, ' ');

/** Where the file wrote what the reader shows, for saving back into the same file (pptxPatch). */
export type PptxTrace = {
  slides: Array<{ slide: DeckSlide; path: string; text: string; tree: XmlSourceElement | undefined; notes?: string; title?: XmlSourceElement; subtitle?: XmlSourceElement; elements: Map<DeckElement, { el: XmlSourceElement; place: ShapePlace }> }>;
  /** The runs and line breaks whose text the reader shows. */
  shown: Set<XmlSourceElement>;
  size: { w: number; h: number };
};
export const newPptxTrace = (): PptxTrace => ({ slides: [], shown: new Set(), size: { w: SLIDE_W_16_9, h: SLIDE_H_16_9 } });
export type ShapePlace = (off: XmlSourceElement | undefined, ext: XmlSourceElement | undefined) => { x: number; y: number; cx: number; cy: number };
const ownPlace: ShapePlace = (off, ext) => ({ x: Number(off?.attrs.x ?? 0), y: Number(off?.attrs.y ?? 0), cx: Number(ext?.attrs.cx ?? 0), cy: Number(ext?.attrs.cy ?? 0) });

/**
 * The shapes of a slide with the shapes inside groups brought up, each with a function that puts its own position in
 * slide coordinates (a group scales and moves its children). A hidden group hides everything in it.
 */
function flattenShapes(children: readonly XmlSourceElement[], place: ShapePlace = ownPlace, hidden = false, depth = 0): Array<{ el: XmlSourceElement; place: ShapePlace; hidden: boolean }> {
  const out: Array<{ el: XmlSourceElement; place: ShapePlace; hidden: boolean }> = [];
  for (const child of children) {
    if (child.local !== 'grpSp') { out.push({ el: child, place, hidden }); continue; }
    if (depth >= 16) continue;
    const groupHidden = hidden || ['1', 'true'].includes(xmlChild(xmlChild(child, 'nvGrpSpPr'), 'cNvPr')?.attrs.hidden ?? '');
    const xfrm = xmlChild(xmlChild(child, 'grpSpPr'), 'xfrm');
    const outer = place(xmlChild(xfrm, 'off'), xmlChild(xfrm, 'ext'));
    const chOff = xmlChild(xfrm, 'chOff');
    const chExt = xmlChild(xfrm, 'chExt');
    const cx0 = Number(chOff?.attrs.x ?? 0);
    const cy0 = Number(chOff?.attrs.y ?? 0);
    const sx = Number(chExt?.attrs.cx) > 0 && outer.cx > 0 ? outer.cx / Number(chExt?.attrs.cx) : 1;
    const sy = Number(chExt?.attrs.cy) > 0 && outer.cy > 0 ? outer.cy / Number(chExt?.attrs.cy) : 1;
    const inner: ShapePlace = (off, ext) => {
      const own = ownPlace(off, ext);
      return { x: outer.x + (own.x - cx0) * sx, y: outer.y + (own.y - cy0) * sy, cx: own.cx * sx, cy: own.cy * sy };
    };
    out.push(...flattenShapes(child.children, inner, groupHidden, depth + 1));
  }
  return out;
}

export function readPptx(pkg: PackageSource, options: { id: string; name?: string; trace?: PptxTrace }): DeckDocument {
  const { trace } = options;
  const presXml = readPartText(pkg, 'ppt/presentation.xml');
  if (!presXml) throw new Error('This file does not contain a ppt/presentation.xml part.');

  const presRoot = xmlTree(presXml);
  const sldSz = xmlChild(presRoot, 'sldSz');
  const slideW = Number(sldSz?.attrs.cx) || SLIDE_W_16_9;
  const slideH = Number(sldSz?.attrs.cy) || SLIDE_H_16_9;
  const aspect: '16:9' | '4:3' = Math.abs(slideW / slideH - 4 / 3) < 0.1 ? '4:3' : '16:9';

  if (trace) trace.size = { w: slideW, h: slideH };
  const presRels = readRels(pkg, 'ppt/_rels/presentation.xml.rels');
  const sldIdLst = xmlChild(presRoot, 'sldIdLst');
  const slidePaths: string[] = [];
  let slidesLeftOut = 0;
  for (const sldId of xmlChildren(sldIdLst, 'sldId')) {
    const rId = sldId.attrs['r:id'] ?? sldId.attrs.id;
    const rel = rId ? presRels.get(rId) : undefined;
    if (!rel) continue;
    const path = resolveTarget('ppt', rel.target);
    // Each slide part is read once, and at most MAX_PPTX_SLIDES of them: a file that lists one part thousands of
    // times cannot make the server inflate it thousands of times.
    if (slidePaths.includes(path)) continue;
    if (slidePaths.length >= MAX_PPTX_SLIDES) { slidesLeftOut += 1; continue; }
    slidePaths.push(path);
  }

  const slides: DeckSlide[] = [];
  const hiddenContent: DeckHiddenItem[] = [];
  let hasMediaOrCharts = false;
  let hiddenSlides = 0;

  slidePaths.forEach((slidePath, slideIdx) => {
    const xml = readPartText(pkg, slidePath);
    if (!xml) return;
    const root = xmlTree(xml);
    const slideHidden = root.attrs.show === '0' || root.attrs.show === 'false';
    const cSld = xmlChild(root, 'cSld');
    const spTree = xmlChild(cSld, 'spTree');

    const relsPath = slidePath.replace(/^ppt\/slides\//, 'ppt/slides/_rels/') + '.rels';
    const slideRels = readRels(pkg, relsPath);
    let notes = '', notesPath: string | undefined, titleShape: XmlSourceElement | undefined, subtitleShape: XmlSourceElement | undefined;
    const from = new Map<DeckElement, { el: XmlSourceElement; place: ShapePlace }>();
    for (const rel of slideRels.values()) {
      if (rel.type.endsWith('/notesSlide')) {
        notesPath = resolveTarget('ppt/slides', rel.target);
        notes = readNotesText(pkg, notesPath);
      } else if (rel.type.endsWith('/chart') || rel.type.endsWith('/image')) {
        hasMediaOrCharts = true;
      }
    }

    let title = '';
    let subtitle: string | undefined;
    const elements: DeckElement[] = [];

    for (const { el: child, place, hidden: groupHidden } of flattenShapes(spTree?.children ?? [])) {
      if (child.local === 'pic' || child.local === 'cxnSp') {
        hasMediaOrCharts = true;
        continue;
      }

      if (child.local === 'graphicFrame') {
        const tbl = xmlChild(xmlChild(xmlChild(child, 'graphic'), 'graphicData'), 'tbl');
        if (!tbl) {
          hasMediaOrCharts = true;
          continue;
        }
        const rows: string[][] = [];
        for (const tr of xmlChildren(tbl, 'tr')) {
          const cells = xmlChildren(tr, 'tc').map(tc => {
            const tx = xmlChild(tc, 'txBody');
            return xmlChildren(tx, 'p').map(textInside).join(' ').trim();
          });
          if (cells.length) rows.push(cells);
        }
        if (rows.length && groupHidden) {
          rows.flat().filter(Boolean).forEach(text => hiddenContent.push({ slideIndex: slideIdx, source: 'hidden-shape', text }));
        } else if (rows.length) {
          const xfrm = xmlChild(child, 'xfrm');
          const box = place(xmlChild(xfrm, 'off'), xmlChild(xfrm, 'ext'));
          const x = Math.round(((box.x || slideW * 0.06) / slideW) * 100);
          const y = Math.round(((box.y || slideH * 0.24) / slideH) * 100);
          const w = Math.max(20, Math.round(((box.cx || slideW * 0.88) / slideW) * 100));
          const h = Math.max(18, Math.round(((box.cy || slideH * 0.55) / slideH) * 100));
          elements.push({ id: newDeckId('el'), kind: 'table', x, y, w, h, headers: rows[0], rows: rows.slice(1) });
          from.set(elements[elements.length - 1], { el: child, place });
        }
        continue;
      }

      if (child.local !== 'sp') continue;
      const nvSpPr = xmlChild(child, 'nvSpPr');
      const cNvPr = xmlChild(nvSpPr, 'cNvPr');
      const isHiddenShape = groupHidden || cNvPr?.attrs.hidden === '1' || cNvPr?.attrs.hidden === 'true';
      const phType = xmlChild(xmlChild(nvSpPr, 'nvPr'), 'ph')?.attrs.type ?? '';
      const spPr = xmlChild(child, 'spPr');
      const xfrm = xmlChild(spPr, 'xfrm');
      const box = place(xmlChild(xfrm, 'off'), xmlChild(xfrm, 'ext'));
      const offX = box.x;
      const offY = box.y;
      const isOffSlide = offX > slideW * 1.1 || offY > slideH * 1.1 || offX < -slideW * 0.5 || offY < -slideH * 0.5;

      const txBody = xmlChild(child, 'txBody');
      const visibleLines: string[] = [];
      /** Every paragraph's visible text, empty ones included (a metric card's label may be empty). */
      const paragraphs: string[] = [];
      let looksBulleted = false, numbered = false;
      let firstSize = 18;
      let firstBold = false, firstItalic = false, align: 'left' | 'center' | 'right' | undefined;

      for (const p of xmlChildren(txBody, 'p')) {
        const pPr = xmlChild(p, 'pPr');
        if (xmlChild(pPr, 'buChar') || xmlChild(pPr, 'buAutoNum')) { looksBulleted = true; numbered ||= Boolean(xmlChild(pPr, 'buAutoNum')); }
        let lineText = '';
        for (const r of p.children) {
          if (r.local === 'br' && !isHiddenShape && !isOffSlide) { lineText += '\n'; trace?.shown.add(r); continue; }
          if (r.local !== 'r') continue;
          const rPr = xmlChild(r, 'rPr');
          const sz = Number(rPr?.attrs.sz ?? '0');
          const runText = textInside(xmlChild(r, 't'));
          if (!runText) continue;
          if (isHiddenShape) {
            hiddenContent.push({ slideIndex: slideIdx, source: 'hidden-shape', text: runText });
            continue;
          }
          if (isOffSlide) {
            hiddenContent.push({ slideIndex: slideIdx, source: 'off-slide', text: runText });
            continue;
          }
          if (sz > 0 && sz <= 150) {
            hiddenContent.push({ slideIndex: slideIdx, source: 'tiny-font', text: runText });
            continue;
          }
          if (sz > 0 && visibleLines.length === 0 && !lineText) firstSize = Math.round(sz / 100);
          if (rPr?.attrs.b === '1' && visibleLines.length === 0 && !lineText) firstBold = true;
          if (rPr?.attrs.i === '1' && visibleLines.length === 0 && !lineText) firstItalic = true;
          if (visibleLines.length === 0 && !lineText) align = ({ l: 'left', ctr: 'center', r: 'right' } as const)[pPr?.attrs.algn ?? ''];
          lineText += runText;
          trace?.shown.add(r);
        }
        paragraphs.push(lineText.trim());
        if (lineText.trim()) visibleLines.push(lineText.trim());
      }

      if (!visibleLines.length) continue;
      const shapeName = cNvPr?.attrs.name ?? '';
      if ((phType === 'title' || phType === 'ctrTitle') || (!title && slideIdx >= 0 && firstSize >= 26)) {
        title = oneLine(visibleLines);
        titleShape = child;
        continue;
      }
      if (phType === 'subTitle' && !subtitle) {
        subtitle = oneLine(visibleLines);
        subtitleShape = child;
        continue;
      }

      const x = Math.max(0, Math.min(90, Math.round((offX / slideW) * 100) || 6));
      const y = Math.max(0, Math.min(90, Math.round((offY / slideH) * 100) || 24));
      const w = Math.max(15, Math.min(96, Math.round(((box.cx || slideW * 0.85) / slideW) * 100)));
      const h = Math.max(12, Math.min(85, Math.round(((box.cy || slideH * 0.5) / slideH) * 100)));

      // This app's own shapes come back as what they were: a metric card (label, value, change) and a callout.
      if (shapeName === 'Metric' && paragraphs.length >= 2 && paragraphs.length <= 3) {
        elements.push({ id: newDeckId('el'), kind: 'metric', x, y, w, h, label: paragraphs[0], value: paragraphs[1], ...(paragraphs[2] ? { delta: paragraphs[2] } : {}) });
      } else if (shapeName === 'Callout' && visibleLines.length === 1) {
        elements.push({ id: newDeckId('el'), kind: 'shape', shape: 'callout', x, y, w, h, text: visibleLines[0] });
      } else if (looksBulleted || visibleLines.length > 1) {
        elements.push({ id: newDeckId('el'), kind: 'bullets', x, y, w, h, items: visibleLines.map(line => oneLine([line])), ...(numbered ? { ordered: true } : {}) });
      } else {
        elements.push({ id: newDeckId('el'), kind: 'text', x, y, w, h, text: visibleLines[0], fontSize: firstSize, ...(firstBold ? { bold: true } : {}), ...(firstItalic ? { italic: true } : {}), ...(align && align !== 'left' ? { align } : {}) });
      }
      from.set(elements[elements.length - 1], { el: child, place });
    }

    if (slideHidden) {
      // A slide hidden in the file is not shown in the deck: its words are kept apart as hidden content.
      const words = slidePlainText({ id: '', layout: 'title-body', title, ...(subtitle ? { subtitle } : {}), elements, notes });
      words.split('\n').map(line => line.trim()).filter(Boolean).forEach(text => hiddenContent.push({ slideIndex: slideIdx, source: 'hidden-slide', text }));
      hiddenSlides += 1;
      return;
    }

    slides.push({
      id: newDeckId('sld'),
      layout: elements.some(e => e.kind === 'table') ? 'table' : !elements.length && subtitle ? 'title' : 'title-body',
      title: title || '',
      ...(subtitle ? { subtitle } : {}),
      elements,
      notes,
    });
    trace?.slides.push({ slide: slides[slides.length - 1], path: slidePath, text: xml, tree: spTree, notes: notesPath, title: titleShape, subtitle: subtitleShape, elements: from });
  });

  const documentId = readCustomDocumentId(pkg);
  const coreTitle = readCoreTitle(pkg);
  const fallbackTitle = options.name ? options.name.replace(/\.[^.]+$/, '') : 'Untitled deck';
  const fidelity: DeckFidelityNote[] = [
    { what: 'Slides, titles, text boxes, bullet lists, tables and speaker notes', status: 'kept', detail: 'Opened from PowerPoint (.pptx).' },
  ];
  if (hasMediaOrCharts) {
    fidelity.push({ what: 'Embedded images, connectors or native charts', status: 'lost', detail: 'DrawingML pictures/charts are not rendered in the slide editor yet.' });
  }
  if (hiddenContent.length) {
    fidelity.push({ what: 'Hidden slide text quarantined', status: 'read-only', detail: `${hiddenContent.length} hidden/off-slide/tiny text items isolated${hiddenSlides ? `, ${hiddenSlides} hidden ${hiddenSlides === 1 ? 'slide' : 'slides'} among them` : ''}.` });
  }
  if (slidesLeftOut) {
    fidelity.push({ what: 'Slides past the limit', status: 'lost', detail: `Only the first ${MAX_PPTX_SLIDES} slides were opened; ${slidesLeftOut} more were left out.` });
  }

  return {
    schema: DECK_SCHEMA,
    id: options.id,
    title: coreTitle || slides[0]?.title || fallbackTitle,
    aspect,
    theme: 'gods-eye-navy',
    slides: slides.length ? slides : [{ id: newDeckId('sld'), layout: 'title', title: fallbackTitle, elements: [], notes: '' }],
    ...(hiddenContent.length ? { hiddenContent } : {}),
    source: {
      format: 'pptx',
      ...(options.name ? { name: options.name } : {}),
      ...(documentId ? { documentId } : {}),
    },
    fidelity,
    updatedAt: Date.now(),
  };
}

export function writePptx(deck: DeckDocument, options: { now?: Date } = {}): { parts: Map<string, string>; fidelity: DeckFidelityNote[] } {
  const slideW = deck.aspect === '4:3' ? SLIDE_W_4_3 : SLIDE_W_16_9;
  const slideH = deck.aspect === '4:3' ? SLIDE_H_4_3 : SLIDE_H_16_9;
  const emuX = (pct: number) => Math.round((pct / 100) * slideW);
  const emuY = (pct: number) => Math.round((pct / 100) * slideH);
  const bgHex = deck.theme === 'executive-light' ? 'F8FAFC' : deck.theme === 'midnight-slate' ? '0F172A' : '0A101B';
  const fgHex = deck.theme === 'executive-light' ? '0F172A' : 'F1F5F9';
  const accentHex = deck.theme === 'executive-light' ? '0B5A8A' : '22D3EE';
  // Cards follow the editor's theme (deckEditor.css): a light deck keeps light cards under its dark text, and each card
  // carries the same soft drop shadow the editor draws.
  const card = deck.theme === 'executive-light'
    ? { fill: 'FFFFFF', label: '475569', head: 'E8EEF5', cell: 'FFFFFF', live: 'EEF4FA', shadowAlpha: 10000 }
    : deck.theme === 'midnight-slate'
      ? { fill: '1E293B', label: '94A3B8', head: '273650', cell: '172033', live: '1E3047', shadowAlpha: 32000 }
      : { fill: '112840', label: '93ADC5', head: '16304C', cell: '0E2136', live: '12263A', shadowAlpha: 32000 };
  const cardShadow = `<a:effectLst><a:outerShdw blurRad="285750" dist="133350" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="${card.shadowAlpha}"/></a:srgbClr></a:outerShdw></a:effectLst>`;

  const parts = new Map<string, string>();
  const overrides: string[] = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>',
  ];

  const presRels: string[] = [
    '<Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
  ];
  const sldIdList: string[] = [];
  let liveDatasetCount = 0;

  deck.slides.forEach((slide, idx) => {
    const n = idx + 1;
    const relId = `rIdSlide${n}`;
    presRels.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`);
    sldIdList.push(`<p:sldId id="${256 + idx}" r:id="${relId}"/>`);
    overrides.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);

    const shapes: string[] = [];
    let shapeId = 2;

    // Title placeholder shape
    const titleY = slide.layout === 'title' ? 28 : 6;
    const titleH = slide.layout === 'title' ? 18 : 13;
    shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="${slide.layout === 'title' ? 'ctrTitle' : 'title'}"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emuX(6)}" y="${emuY(titleY)}"/><a:ext cx="${emuX(88)}" cy="${emuY(titleH)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${slide.layout === 'title' ? 3600 : 2800}" b="1"><a:solidFill><a:srgbClr val="${fgHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(slide.title)}</a:t></a:r></a:p></p:txBody></p:sp>`,
    );

    if (slide.subtitle) {
      shapes.push(
        `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="Subtitle"/><p:cNvSpPr/><p:nvPr><p:ph type="subTitle"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emuX(6)}" y="${emuY(50)}"/><a:ext cx="${emuX(88)}" cy="${emuY(14)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1800"><a:solidFill><a:srgbClr val="${accentHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(slide.subtitle)}</a:t></a:r></a:p></p:txBody></p:sp>`,
      );
    }

    for (const el of slide.elements) {
      const off = `<a:off x="${emuX(el.x)}" y="${emuY(el.y)}"/><a:ext cx="${emuX(el.w)}" cy="${emuY(el.h)}"/>`;
      if (el.kind === 'text') {
        const sz = (el.fontSize ?? 18) * 100;
        shapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="Text"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${off}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p>${el.align && el.align !== 'left' ? `<a:pPr algn="${el.align === 'center' ? 'ctr' : 'r'}"/>` : ''}${el.text.split('\n').map(line => `<a:r><a:rPr lang="en-US" sz="${sz}"${el.bold ? ' b="1"' : ''}${el.italic ? ' i="1"' : ''}><a:solidFill><a:srgbClr val="${/^#[0-9a-f]{6}$/i.test(el.color ?? '') ? el.color!.slice(1).toUpperCase() : fgHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(line)}</a:t></a:r>`).join('<a:br/>')}</a:p></p:txBody></p:sp>`,
        );
      } else if (el.kind === 'bullets') {
        const paras = el.items
          .map(
            item =>
              `<a:p><a:pPr>${el.ordered ? '<a:buAutoNum type="arabicPeriod"/>' : '<a:buChar char="•"/>'}</a:pPr><a:r><a:rPr lang="en-US" sz="1800"><a:solidFill><a:srgbClr val="${fgHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(item)}</a:t></a:r></a:p>`,
          )
          .join('');
        shapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="Bullets"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${off}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${paras}</p:txBody></p:sp>`,
        );
      } else if (el.kind === 'metric') {
        shapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="Metric"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${off}</a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${card.fill}"/></a:solidFill>${cardShadow}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1300"><a:solidFill><a:srgbClr val="${card.label}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(el.label)}</a:t></a:r></a:p><a:p><a:r><a:rPr lang="en-US" sz="2800" b="1"><a:solidFill><a:srgbClr val="${fgHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(el.value)}</a:t></a:r></a:p>${el.delta ? `<a:p><a:r><a:rPr lang="en-US" sz="1400"><a:solidFill><a:srgbClr val="${accentHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(el.delta)}</a:t></a:r></a:p>` : ''}</p:txBody></p:sp>`,
        );
      } else if (el.kind === 'table') {
        const cols = Math.max(el.headers.length, ...el.rows.map(r => r.length), 1);
        const colW = Math.floor(emuX(el.w) / cols);
        const allRows = [el.headers, ...el.rows];
        const rowH = Math.max(360_000, Math.floor(emuY(el.h) / Math.max(allRows.length, 1)));
        const gridCols = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('');
        const trs = allRows
          .map(
            (row, rIdx) =>
              `<a:tr h="${rowH}">${Array.from({ length: cols }, (_, cIdx) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400"${rIdx === 0 ? ' b="1"' : ''}><a:solidFill><a:srgbClr val="${fgHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(row[cIdx] ?? '')}</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="${rIdx === 0 ? card.head : card.cell}"/></a:solidFill></a:tcPr></a:tc>`).join('')}</a:tr>`,
          )
          .join('');
        shapes.push(
          `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${shapeId++}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${off}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
        );
      } else if (el.kind === 'shape') {
        shapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="Callout"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${off}</a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${card.fill}"/></a:solidFill>${cardShadow}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1600"><a:solidFill><a:srgbClr val="${fgHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(el.text ?? '')}</a:t></a:r></a:p></p:txBody></p:sp>`,
        );
      } else if (el.kind === 'live-dataset') {
        liveDatasetCount += 1;
        shapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId++}" name="LiveDataset"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>${off}</a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${card.live}"/></a:solidFill>${cardShadow}</p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1600" b="1"><a:solidFill><a:srgbClr val="${accentHex}"/></a:solidFill></a:rPr><a:t>${xmlEscapeText(`[Live Dataset: ${el.title}]`)}</a:t></a:r></a:p></p:txBody></p:sp>`,
        );
      }
    }

    parts.set(
      `ppt/slides/slide${n}.xml`,
      `${HEAD}<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join('')}</p:spTree></p:cSld></p:sld>`,
    );

    const slideRels: string[] = [
      '<Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
    ];
    if (slide.notes.trim()) {
      overrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
      slideRels.push(`<Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/>`);
      parts.set(
        `ppt/notesSlides/notesSlide${n}.xml`,
        `${HEAD}<p:notes xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${xmlEscapeText(slide.notes)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
      );
    }
    parts.set(`ppt/slides/_rels/slide${n}.xml.rels`, `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join('')}</Relationships>`);
  });

  const nowIso = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  parts.set(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`,
  );
  parts.set(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>`,
  );
  parts.set(
    'docProps/core.xml',
    `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscapeText(deck.title)}</dc:title><dc:creator>God's Eye</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified></cp:coreProperties>`,
  );
  parts.set(
    'docProps/app.xml',
    `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>God's Eye Report Studio</Application><Slides>${deck.slides.length}</Slides></Properties>`,
  );
  parts.set(
    'docProps/custom.xml',
    `${HEAD}<Properties xmlns="${CUSTOM_NS}" xmlns:vt="${VT_NS}"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="GodsEyeDocumentId"><vt:lpwstr>${xmlEscapeText(deck.id)}</vt:lpwstr></property></Properties>`,
  );
  parts.set(
    'ppt/presentation.xml',
    `${HEAD}<p:presentation xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>${sldIdList.join('')}</p:sldIdLst><p:sldSz cx="${slideW}" cy="${slideH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  );
  parts.set('ppt/_rels/presentation.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`);
  parts.set(
    'ppt/slideMasters/slideMaster1.xml',
    `${HEAD}<p:sldMaster xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout1"/></p:sldLayoutIdLst></p:sldMaster>`,
  );
  parts.set(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`,
  );
  parts.set(
    'ppt/slideLayouts/slideLayout1.xml',
    `${HEAD}<p:sldLayout xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}" type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`,
  );
  parts.set(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
  );
  parts.set(
    'ppt/theme/theme1.xml',
    `${HEAD}<a:theme xmlns:a="${A_NS}" name="GodsEyeNavy"><a:themeElements><a:clrScheme name="GodsEye"><a:dk1><a:srgbClr val="0A101B"/></a:dk1><a:lt1><a:srgbClr val="F8FAFC"/></a:lt1><a:dk2><a:srgbClr val="121C2E"/></a:dk2><a:lt2><a:srgbClr val="CBD5E1"/></a:lt2><a:accent1><a:srgbClr val="22D3EE"/></a:accent1><a:accent2><a:srgbClr val="38BDF8"/></a:accent2><a:accent3><a:srgbClr val="0EA5E9"/></a:accent3><a:accent4><a:srgbClr val="818CF8"/></a:accent4><a:accent5><a:srgbClr val="34D399"/></a:accent5><a:accent6><a:srgbClr val="FBBF24"/></a:accent6><a:hlink><a:srgbClr val="38BDF8"/></a:hlink><a:folHlink><a:srgbClr val="A78BFA"/></a:folHlink></a:clrScheme><a:fontScheme name="GodsEye"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme><a:fmtScheme name="GodsEye"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
  );

  const fidelity: DeckFidelityNote[] = [
    { what: 'Slides, titles, text boxes, bullet lists, metrics, tables and speaker notes', status: 'kept', detail: 'Saved as ECMA-376 PresentationML (.pptx) with GodsEyeDocumentId in custom properties.' },
  ];
  if (liveDatasetCount > 0) {
    fidelity.push({ what: 'Live dataset cards', status: 'read-only', detail: `${liveDatasetCount} live dataset card${liveDatasetCount === 1 ? '' : 's'} exported as static callouts in .pptx; live bindings stay in Unified Memory.` });
  }
  return { parts, fidelity };
}
