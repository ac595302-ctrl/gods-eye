import { applyXmlEdits, xmlChildren, xmlEscapeAttr, xmlTree, type XmlEdit } from '../../../sheets/shared/xml';
import { relsPathOf, resolvePartPath } from '../../../sheets/shared/files/spreadsheetMl';
import type { PackageSource } from '../../../sheets/shared/files/xlsxRead';

/** The parts of a file that is saved back into itself (21 Dec 2026): the parts nobody changed stay byte for byte (charts,
 * pictures, themes, macros, whatever our editors do not know), and the changed ones are written over them. Office Open
 * XML packages also keep a list of content types and, for each part, a list of relations; the helpers here add to them
 * and take away from them in place. */

/** A changed package: a part's new text or bytes, or null for a part that goes away. */
export type PartChanges = Map<string, string | Uint8Array | null>;
/** What the saved file would not hold, in words a person understands. */
export type SaveLoss = { what: string; detail: string };
/** What an original changed into: the parts to write over it, and what the file would not hold. */
export type PatchedParts = { changes: PartChanges; losses: SaveLoss[] };

export type PartRelation = { id: string; type: string; target: string; path: string; external: boolean };
const PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export class PackageParts {
  readonly changes: PartChanges = new Map();
  private readonly names: Map<string, string>;
  constructor(readonly source: PackageSource) { this.names = new Map(source.names.map(name => [name.toLowerCase(), name])); }

  /** The part's name as the package writes it. */
  nameOf(name: string): string { return this.names.get(name.toLowerCase()) ?? name; }
  has(name: string): boolean {
    const own = this.nameOf(name);
    return this.changes.has(own) ? this.changes.get(own) !== null : this.names.has(name.toLowerCase());
  }
  text(name: string): string | undefined {
    const own = this.nameOf(name), changed = this.changes.get(own);
    if (changed !== undefined) return changed === null ? undefined : typeof changed === 'string' ? changed : new TextDecoder().decode(changed);
    const bytes = this.source.read(own);
    if (!bytes) return undefined;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    return new TextDecoder('utf-8').decode(bytes);
  }
  set(name: string, text: string) {
    const own = this.nameOf(name);
    // A part written in UTF-16 is written back in UTF-8, so its first line may not name another encoding.
    this.changes.set(own, text.replace(/^(<\?xml[^>]*?encoding=)("[^"]*"|'[^']*')/, '$1"UTF-8"'));
    if (!this.names.has(name.toLowerCase())) this.names.set(name.toLowerCase(), own);
  }
  edit(name: string, edits: readonly XmlEdit[]) { if (edits.length) this.set(name, applyXmlEdits(this.text(name)!, edits)); }
  remove(name: string) {
    if (!this.has(name)) return;
    this.changes.set(this.nameOf(name), null);
    const relations = relsPathOf(name);
    if (this.has(relations)) this.changes.set(this.nameOf(relations), null);
    this.dropType(name);
  }
  /** The first free part name of this form: free('xl/tables/table', '.xml') gives xl/tables/table3.xml. */
  free(before: string, after: string): string { for (let n = 1; ; n++) if (!this.has(`${before}${n}${after}`)) return `${before}${n}${after}`; }

  // ---------- relations ----------
  relations(part: string): PartRelation[] {
    const text = this.text(relsPathOf(part));
    if (!text) return [];
    return xmlChildren(xmlTree(text), 'Relationship').map(item => {
      const external = item.attrs.TargetMode === 'External', target = item.attrs.Target ?? '';
      return { id: item.attrs.Id ?? '', type: item.attrs.Type ?? '', target, path: external ? '' : resolvePartPath(part, target), external };
    });
  }
  /** Adds a relation and returns its id. */
  relate(part: string, type: string, target: string, external = false): string {
    const path = relsPathOf(part), used = new Set(this.relations(part).map(item => item.id));
    let n = used.size + 1;
    while (used.has(`rId${n}`)) n++;
    const own = `<Relationship Id="rId${n}" Type="${type}" Target="${xmlEscapeAttr(target)}"${external ? ' TargetMode="External"' : ''}/>`;
    const text = this.text(path);
    if (!text) this.set(path, `${HEAD}<Relationships xmlns="${PKG_RELS}">${own}</Relationships>`);
    else this.set(path, insertInside(text, own));
    return `rId${n}`;
  }
  unrelate(part: string, id: string) {
    const path = relsPathOf(part), text = this.text(path);
    if (!text) return;
    const item = xmlChildren(xmlTree(text), 'Relationship').find(entry => entry.attrs.Id === id);
    if (item) this.edit(path, [{ start: item.start, end: item.end, text: '' }]);
  }

  // ---------- content types ----------
  private types() { return this.text('[Content_Types].xml')!; }
  setType(part: string, type: string) {
    const root = xmlTree(this.types()), own = root.children.find(item => item.local === 'Override' && (item.attrs.PartName ?? '').toLowerCase() === `/${part}`.toLowerCase());
    if (own) { if (own.attrs.ContentType !== type) this.edit('[Content_Types].xml', [{ start: own.start, end: own.end, text: `<Override PartName="/${xmlEscapeAttr(part)}" ContentType="${type}"/>` }]); return; }
    this.set('[Content_Types].xml', insertInside(this.types(), `<Override PartName="/${xmlEscapeAttr(part)}" ContentType="${type}"/>`));
  }
  setExtensionType(extension: string, type: string) {
    const root = xmlTree(this.types());
    if (root.children.some(item => item.local === 'Default' && (item.attrs.Extension ?? '').toLowerCase() === extension.toLowerCase())) return;
    this.edit('[Content_Types].xml', [{ start: root.openEnd, end: root.openEnd, text: `<Default Extension="${extension}" ContentType="${type}"/>` }]);
  }
  private dropType(part: string) {
    const text = this.text('[Content_Types].xml');
    if (!text) return;
    const own = xmlTree(text).children.find(item => item.local === 'Override' && (item.attrs.PartName ?? '').toLowerCase() === `/${part}`.toLowerCase());
    if (own) this.edit('[Content_Types].xml', [{ start: own.start, end: own.end, text: '' }]);
  }
}

/** Text put just before the end of a document's own element. */
export function insertInside(text: string, added: string): string {
  const root = xmlTree(text);
  if (root.closeStart !== root.openEnd || text[root.openEnd - 2] !== '/') return `${text.slice(0, root.closeStart)}${added}${text.slice(root.closeStart)}`;
  // An empty element (<Types …/>) is opened first.
  return `${text.slice(0, root.openEnd - 2).trimEnd()}>${added}</${root.name}>${text.slice(root.end)}`;
}
