import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';
import { xmlChild, xmlChildren, xmlEscapeAttr, xmlEscapeText, xmlTree, type XmlElement } from '../../../sheets/shared/xml';
import {
  DECK_SCHEMA,
  newDeckId,
  type DeckDocument,
  type DeckElement,
  type DeckFidelityNote,
  type DeckHiddenItem,
  type DeckSlide,
} from '../deckModel';

/**
 * Clean-room OpenDocument Presentation (.odp) translator (F-407 C3, OASIS ODF 1.3).
 * Reads & writes slides (<draw:page>), text boxes, bullet lists, tables, speaker notes (<presentation:notes>),
 * and `GodsEyeDocumentId` in `meta.xml`.
 */

export const ODP_MEDIA_TYPE = 'application/vnd.oasis.opendocument.presentation';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const dec = new TextDecoder();

function readPartText(pkg: PackageSource, name: string): string | undefined {
  const bytes = pkg.read(name) ?? pkg.read(name.replace(/^\//, ''));
  return bytes ? dec.decode(bytes) : undefined;
}

function textInside(el: XmlElement | undefined): string {
  if (!el) return '';
  let out = el.text || '';
  for (const child of el.children) out += textInside(child);
  return out;
}

/** The slide size in centimetres: the page layout the first master page names in styles.xml. A file can list the
 * handout or notes layout (portrait paper) first, so that one is never taken for the slide. Without a master page, the
 * first landscape layout; without any, the size this app writes (33.867 × 19.05). */
function readPageSize(pkg: PackageSource): { w: number; h: number } {
  const fallback = { w: 33.867, h: 19.05 };
  const stylesXml = readPartText(pkg, 'styles.xml');
  if (!stylesXml) return fallback;
  const layouts: Array<{ name: string; w: number; h: number }> = [];
  for (const match of stylesXml.matchAll(/<style:page-layout\b[^>]*style:name="([^"]+)"[^>]*>([\s\S]*?)<\/style:page-layout>/g)) {
    const width = /fo:page-width="([^"]+)"/.exec(match[2])?.[1];
    const height = /fo:page-height="([^"]+)"/.exec(match[2])?.[1];
    const w = width ? lengthInCm(width) : null;
    const h = height ? lengthInCm(height) : null;
    if (w && h && w > 0 && h > 0) layouts.push({ name: match[1], w, h });
  }
  const masterLayout = /<style:master-page\b[^>]*style:page-layout-name="([^"]+)"/.exec(stylesXml)?.[1];
  const chosen = layouts.find(layout => layout.name === masterLayout) ?? layouts.find(layout => layout.w >= layout.h);
  return chosen ? { w: chosen.w, h: chosen.h } : fallback;
}

function lengthInCm(value: string): number | null {
  const match = /^(-?[\d.]+)(cm|mm|in|pt|px)?$/.exec(value.trim());
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  const unit = match[2] ?? 'cm';
  return unit === 'mm' ? n / 10 : unit === 'in' ? n * 2.54 : unit === 'pt' ? (n / 72) * 2.54 : unit === 'px' ? (n / 96) * 2.54 : n;
}

/** A frame's place as percentages of the slide (the editor's unit), with sensible defaults when it gives none. */
function framePlace(frame: XmlElement, page: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const pct = (attr: string, size: number, fallback: number) => {
    const raw = frame.attrs[attr];
    const cm = raw ? lengthInCm(raw) : null;
    return cm === null ? fallback : Math.round((cm / size) * 1000) / 10;
  };
  return { x: pct('svg:x', page.w, 6), y: pct('svg:y', page.h, 24), w: Math.max(5, pct('svg:width', page.w, 88)), h: Math.max(5, pct('svg:height', page.h, 20)) };
}

export function readOdp(pkg: PackageSource, options: { id: string; name?: string }): DeckDocument {
  const contentXml = readPartText(pkg, 'content.xml');
  if (!contentXml) throw new Error('This file does not contain an OpenDocument content.xml part.');

  const root = xmlTree(contentXml);
  const pres = xmlChild(xmlChild(root, 'body'), 'presentation');
  if (!pres) throw new Error('content.xml has no <office:presentation> body.');

  let metaTitle: string | undefined;
  let documentId: string | undefined;
  const metaXml = readPartText(pkg, 'meta.xml');
  if (metaXml) {
    try {
      const meta = xmlChild(xmlTree(metaXml), 'meta');
      metaTitle = textInside(xmlChild(meta, 'title')).trim() || undefined;
      for (const ud of xmlChildren(meta, 'user-defined')) {
        if (ud.attrs['meta:name'] === 'GodsEyeDocumentId') {
          documentId = textInside(ud).trim() || undefined;
        }
      }
    } catch { /* ignore */ }
  }

  const page = readPageSize(pkg);
  const hiddenContent: DeckHiddenItem[] = [];
  let hasMedia = false;
  const slides: DeckSlide[] = [];
  xmlChildren(pres, 'page').forEach((pageEl, slideIdx) => {
    let title = '';
    let subtitle: string | undefined;
    const elements: DeckElement[] = [];
    let notes = '';
    const frames = xmlChildren(pageEl, 'frame');
    // Only a frame marked as the title is the title, unless the page marks none (a file from another app).
    const marksTitle = frames.some(frame => frame.attrs['presentation:class'] === 'title');

    for (const frame of frames) {
      const pClass = frame.attrs['presentation:class'] ?? '';
      const at = framePlace(frame, page);
      if (xmlChild(frame, 'image') || xmlChild(frame, 'object')) hasMedia = true;
      const offSlide = at.x > 110 || at.y > 110 || at.x + at.w < 0 || at.y + at.h < 0;
      const tbl = xmlChild(frame, 'table');
      if (tbl) {
        const rows = xmlChildren(tbl, 'table-row').map(tr =>
          xmlChildren(tr, 'table-cell').map(tc => xmlChildren(tc, 'p').map(textInside).join(' ').trim()),
        );
        if (offSlide) rows.flat().filter(Boolean).forEach(text => hiddenContent.push({ slideIndex: slideIdx, source: 'off-slide', text }));
        else if (rows.length) elements.push({ id: newDeckId('el'), kind: 'table', ...at, headers: rows[0], rows: rows.slice(1) });
        continue;
      }
      const box = xmlChild(frame, 'text-box');
      if (!box) continue;
      const list = xmlChild(box, 'list');
      const paragraphs = list
        ? xmlChildren(list, 'list-item').map(li => xmlChildren(li, 'p').map(textInside).join(' ').trim())
        : xmlChildren(box, 'p').map(textInside).map(text => text.trim());
      const lines = paragraphs.filter(Boolean);
      if (!lines.length) continue;
      if (offSlide) {
        lines.forEach(text => hiddenContent.push({ slideIndex: slideIdx, source: 'off-slide', text }));
        continue;
      }
      const name = frame.attrs['draw:name'] ?? '';
      if (pClass === 'title' || (!marksTitle && !title && !pClass)) {
        title = lines.join(' ');
      } else if (pClass === 'subtitle' && !subtitle) {
        subtitle = lines.join(' ');
      } else if (/^Metric( \d+)?$/.test(name) && !list && paragraphs.length >= 2 && paragraphs.length <= 3) {
        // This app's own metric card: label, value and change, one paragraph each.
        elements.push({ id: newDeckId('el'), kind: 'metric', ...at, label: paragraphs[0], value: paragraphs[1], ...(paragraphs[2] ? { delta: paragraphs[2] } : {}) });
      } else if (/^Callout( \d+)?$/.test(name) && lines.length === 1) {
        elements.push({ id: newDeckId('el'), kind: 'shape', shape: 'callout', ...at, text: lines[0] });
      } else if (list || lines.length > 1) {
        elements.push({ id: newDeckId('el'), kind: 'bullets', ...at, items: lines });
      } else {
        elements.push({ id: newDeckId('el'), kind: 'text', ...at, text: lines[0] });
      }
    }

    const notesEl = xmlChild(pageEl, 'notes');
    if (notesEl) {
      const noteLines: string[] = [];
      for (const frame of xmlChildren(notesEl, 'frame')) {
        const box = xmlChild(frame, 'text-box');
        if (!box) continue;
        for (const p of xmlChildren(box, 'p')) {
          const t = textInside(p).trim();
          if (t) noteLines.push(t);
        }
      }
      notes = noteLines.join('\n');
    }

    slides.push({
      id: newDeckId('sld'),
      layout: elements.some(e => e.kind === 'table') ? 'table' : !elements.length && subtitle ? 'title' : 'title-body',
      title: title || '',
      ...(subtitle ? { subtitle } : {}),
      elements,
      notes,
    });
  });

  const fallbackTitle = options.name ? options.name.replace(/\.[^.]+$/, '') : 'Untitled deck';
  const fidelity: DeckFidelityNote[] = [
    { what: 'Slides, titles, text boxes, bullet lists, tables and speaker notes', status: 'kept', detail: 'Opened from OpenDocument Presentation (.odp), with each frame\'s place on the slide.' },
  ];
  if (hasMedia) {
    fidelity.push({ what: 'Images and embedded objects', status: 'lost', detail: 'Pictures and embedded objects are not shown in the slide editor yet.' });
  }
  if (hiddenContent.length) {
    fidelity.push({ what: 'Text outside the slide quarantined', status: 'read-only', detail: `${hiddenContent.length} text ${hiddenContent.length === 1 ? 'item' : 'items'} placed outside the slide kept apart in Hidden content.` });
  }

  return {
    schema: DECK_SCHEMA,
    id: options.id,
    title: metaTitle || slides[0]?.title || fallbackTitle,
    aspect: '16:9',
    theme: 'gods-eye-navy',
    slides: slides.length ? slides : [{ id: newDeckId('sld'), layout: 'title', title: fallbackTitle, elements: [], notes: '' }],
    ...(hiddenContent.length ? { hiddenContent } : {}),
    source: {
      format: 'odp',
      ...(options.name ? { name: options.name } : {}),
      ...(documentId ? { documentId } : {}),
    },
    fidelity,
    updatedAt: Date.now(),
  };
}

export function writeOdp(deck: DeckDocument, options: { now?: Date } = {}): { parts: Map<string, string>; fidelity: DeckFidelityNote[] } {
  const cmW = deck.aspect === '4:3' ? 25.4 : 33.867;
  const cmH = 19.05;
  const pos = (x: number, y: number, w: number, h: number) =>
    `svg:x="${((x / 100) * cmW).toFixed(2)}cm" svg:y="${((y / 100) * cmH).toFixed(2)}cm" svg:width="${((w / 100) * cmW).toFixed(2)}cm" svg:height="${((h / 100) * cmH).toFixed(2)}cm"`;

  let liveDatasetCount = 0;
  let metricCount = 0;
  let calloutCount = 0;
  const pages = deck.slides.map((slide, idx) => {
    const frames: string[] = [
      `<draw:frame presentation:class="title" ${pos(6, 6, 88, 14)}><draw:text-box><text:p>${xmlEscapeText(slide.title)}</text:p></draw:text-box></draw:frame>`,
    ];
    if (slide.subtitle) {
      frames.push(`<draw:frame presentation:class="subtitle" ${pos(6, 48, 88, 14)}><draw:text-box><text:p>${xmlEscapeText(slide.subtitle)}</text:p></draw:text-box></draw:frame>`);
    }
    for (const el of slide.elements) {
      const box = pos(el.x, el.y, el.w, el.h);
      if (el.kind === 'text') {
        frames.push(`<draw:frame ${box}><draw:text-box><text:p>${xmlEscapeText(el.text)}</text:p></draw:text-box></draw:frame>`);
      } else if (el.kind === 'bullets') {
        frames.push(`<draw:frame ${box}><draw:text-box><text:list>${el.items.map(item => `<text:list-item><text:p>${xmlEscapeText(item)}</text:p></text:list-item>`).join('')}</text:list></draw:text-box></draw:frame>`);
      } else if (el.kind === 'metric') {
        // Label, value and change as separate paragraphs in a frame named Metric, so the card comes back as a card.
        metricCount += 1;
        frames.push(`<draw:frame draw:name="Metric ${metricCount}" ${box}><draw:text-box><text:p>${xmlEscapeText(el.label)}</text:p><text:p>${xmlEscapeText(el.value)}</text:p>${el.delta ? `<text:p>${xmlEscapeText(el.delta)}</text:p>` : ''}</draw:text-box></draw:frame>`);
      } else if (el.kind === 'table') {
        const cols = Math.max(el.headers.length, ...el.rows.map(r => r.length), 1);
        const allRows = [el.headers, ...el.rows];
        const rowXml = allRows
          .map(r => `<table:table-row>${Array.from({ length: cols }, (_, i) => `<table:table-cell office:value-type="string"><text:p>${xmlEscapeText(r[i] ?? '')}</text:p></table:table-cell>`).join('')}</table:table-row>`)
          .join('');
        frames.push(`<draw:frame ${box}><table:table>${Array.from({ length: cols }, () => '<table:table-column/>').join('')}${rowXml}</table:table></draw:frame>`);
      } else if (el.kind === 'shape') {
        calloutCount += 1;
        frames.push(`<draw:frame draw:name="Callout ${calloutCount}" ${box}><draw:text-box><text:p>${xmlEscapeText(el.text ?? '')}</text:p></draw:text-box></draw:frame>`);
      } else if (el.kind === 'live-dataset') {
        liveDatasetCount += 1;
        frames.push(`<draw:frame ${box}><draw:text-box><text:p>${xmlEscapeText(`[Live Dataset: ${el.title}]`)}</text:p></draw:text-box></draw:frame>`);
      }
    }
    const notesXml = slide.notes.trim()
      ? `<presentation:notes><draw:frame presentation:class="notes" ${pos(8, 55, 84, 35)}><draw:text-box><text:p>${xmlEscapeText(slide.notes)}</text:p></draw:text-box></draw:frame></presentation:notes>`
      : '';
    return `<draw:page draw:name="slide${idx + 1}">${frames.join('')}${notesXml}</draw:page>`;
  });

  const nowIso = (options.now ?? new Date()).toISOString();
  const parts = new Map<string, string>();
  parts.set('mimetype', ODP_MEDIA_TYPE);
  parts.set(
    'META-INF/manifest.xml',
    `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="${ODP_MEDIA_TYPE}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
  );
  parts.set(
    'meta.xml',
    `${HEAD}<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.3"><office:meta><dc:title>${xmlEscapeText(deck.title)}</dc:title><dc:date>${nowIso}</dc:date><meta:generator>God's Eye Report Studio</meta:generator><meta:user-defined meta:name="GodsEyeDocumentId">${xmlEscapeText(deck.id)}</meta:user-defined></office:meta></office:document-meta>`,
  );
  parts.set(
    'styles.xml',
    `${HEAD}<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" office:version="1.3"><office:styles/></office:document-styles>`,
  );
  parts.set(
    'content.xml',
    `${HEAD}<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3"><office:body><office:presentation>${pages.join('')}</office:presentation></office:body></office:document-content>`,
  );

  const fidelity: DeckFidelityNote[] = [
    { what: 'Slides, titles, text boxes, bullet lists, metrics, tables and speaker notes', status: 'kept', detail: 'Saved as OpenDocument Presentation 1.3 (.odp) with GodsEyeDocumentId in meta.xml.' },
  ];
  if (liveDatasetCount > 0) {
    fidelity.push({ what: 'Live dataset cards', status: 'read-only', detail: `${liveDatasetCount} live dataset card${liveDatasetCount === 1 ? '' : 's'} exported as static text in .odp; live bindings stay in Unified Memory.` });
  }
  return { parts, fidelity };
}
