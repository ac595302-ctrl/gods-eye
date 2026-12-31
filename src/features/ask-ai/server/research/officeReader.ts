import { load } from 'cheerio';
import path from 'node:path';
import { readZip } from './archiveReader';

const OFFICE = /\.(docx|xlsx|pptx|odt|ods|odp)$/i;
export const isOffice = (name: string) => OFFICE.test(name);
function xml(data: Buffer) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('XML entities are not supported.');
  return load(text, { xmlMode: true });
}
/** Extract cached values only; never evaluate formulas, macros, links, or embedded objects. */
export async function officeText(name: string, data: Buffer): Promise<string> {
  const entries = await readZip(data), files = new Map(entries.map(entry => [entry.name, entry.data]));
  const relationships = (file: string) => {
    const source = files.get(file), targets = new Map<string, { target: string; type: string }>(); if (!source) return targets;
    const $ = xml(source), base = path.posix.dirname(path.posix.dirname(file));
    $('Relationship').each((_i, node) => { const item = $(node), raw = item.attr('Target') || '', id = item.attr('Id'); if (!id || item.attr('TargetMode') === 'External' || /[\\\u0000-\u001f]|^[a-z]+:/i.test(raw)) return;
      const target = path.posix.normalize(raw.startsWith('/') ? raw.slice(1) : path.posix.join(base, raw)); if (!target.startsWith('../') && files.has(target)) targets.set(id, { target, type: item.attr('Type') || '' });
    }); return targets;
  };
  const paragraphs = (file: string, selector: string, words: string) => {
    const bytes = files.get(file); if (!bytes) return '';
    const $ = xml(bytes); return $(selector).map((_i, element) => $(element).find(words).map((_j, child) => $(child).text()).get().join('')).get().join('\n');
  };
  if (/\.docx$/i.test(name)) {
    if (!files.has('word/document.xml')) throw new Error('Not a Word document.');
    return ['word/document.xml', ...[...files.keys()].filter(key => /^word\/(header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(key))].map(file => paragraphs(file, 'w\\:p', 'w\\:t')).join('\n');
  }
  if (/\.pptx$/i.test(name)) {
    const manifest = files.get('ppt/presentation.xml'), rels = relationships('ppt/_rels/presentation.xml.rels');
    const $p = manifest ? xml(manifest) : null;
    const ordered = $p ? $p('p\\:sldId').map((_i, node) => rels.get($p(node).attr('r:id') || '')?.target).get().filter((value): value is string => typeof value === 'string' && /^ppt\/slides\/slide\d+\.xml$/.test(value)) : [];
    const slides = ordered.length ? ordered : [...files.keys()].filter(key => /^ppt\/slides\/slide\d+\.xml$/.test(key)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    if (!slides.length) throw new Error('Not a PowerPoint document.');
    return slides.map((file, index) => { const rels = relationships(`ppt/slides/_rels/${path.posix.basename(file)}.rels`); const note = [...rels.values()].find(value => /\/notesSlide$/.test(value.type))?.target; return `Slide ${index + 1}\n${paragraphs(file, 'a\\:p', 'a\\:t')}${note ? `\n${paragraphs(note, 'a\\:p', 'a\\:t')}` : ''}`; }).join('\n\n');
  }
  if (/\.xlsx$/i.test(name)) {
    const shared = files.get('xl/sharedStrings.xml'); const $s = shared ? xml(shared) : null;
    const strings = $s ? $s('si').map((_i, node) => $s(node).find('t').map((_j, text) => $s(text).text()).get().join('')).get() : [];
    const workbook = files.get('xl/workbook.xml'); if (!workbook) throw new Error('Not an Excel workbook.');
    const $w = xml(workbook), rels = relationships('xl/_rels/workbook.xml.rels');
    const ordered = $w('sheet').map((_i, element) => { const node = $w(element), file = rels.get(node.attr('r:id') || '')?.target; return file && /^xl\/worksheets\/sheet\d+\.xml$/.test(file) ? { file, label: node.attr('name') || path.posix.basename(file) } : undefined; }).get().filter(Boolean);
    const sheets = ordered.length ? ordered : [...files.keys()].filter(key => /^xl\/worksheets\/sheet\d+\.xml$/.test(key)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0])).map(file => ({ file, label: path.posix.basename(file) }));
    return sheets.map(({ file, label }) => { const $ = xml(files.get(file)!); return `Sheet: ${label}\n${$('row').map((_i, row) => $(row).find('c').map((_j, cell) => { const c = $(cell), value = c.find('v').text(); return `${c.attr('r') || ''}: ${c.attr('t') === 's' ? strings[Number(value)] || '' : c.attr('t') === 'inlineStr' ? c.find('t').text() : value}${c.find('f').length ? ' [cached formula value; not recalculated]' : ''}`; }).get().join(' | ')).get().join('\n')}`; }).join('\n\n');
  }
  const content = files.get('content.xml'); if (!content) throw new Error('Not an OpenDocument file.');
  const $ = xml(content);
  return $('text\\:p, text\\:h').map((_i, element) => $(element).text()).get().join('\n');
}
