/** A small XML reader and writer helpers for our own file translators (F-407 C1b), written from the XML 1.0 and
 * Namespaces in XML recommendations. It reads elements, attributes, text and CDATA, resolves namespace prefixes, and
 * refuses document type declarations (no entity expansion, so no entity bombs and no outside files). It runs the same
 * in the server, a window and a worker: no DOM is needed.
 *
 * Two ways to read: `xmlScan` calls back for each element and text run (for large worksheet parts read in one pass),
 * and `xmlTree` builds a light tree (for small parts: workbook, styles, relationships). */

export class XmlSyntaxError extends Error {
  constructor(message: string, readonly at: number) { super(message); this.name = 'XmlSyntaxError'; }
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
type Scope = ReadonlyMap<string, string>;

/** An element as the reader meets it. */
export type XmlOpen = {
  /** The name as written, with its prefix. */
  name: string;
  /** The name without its prefix. */
  local: string;
  /** The namespace the prefix (or the default namespace) stands for; '' for none. */
  ns: string;
  /** Attributes by the name as written (prefix included). */
  attrs: Readonly<Record<string, string>>;
  /** True for an element written as <name/>. */
  empty: boolean;
  /** The prefixes in force for this element (for attributes and values that carry a prefix). */
  scope: Scope;
  /** Where the start tag begins and ends in the text (for writing back only the parts that changed). */
  start: number; end: number;
};

export type XmlHandlers = {
  open?(element: XmlOpen): void;
  /** `start` and `end`: where the end tag stands; both are the end of the start tag for an element written as <name/>. */
  close?(local: string, ns: string, start: number, end: number): void;
  /** `start` and `end`: where the text stands in the source (escaped there). */
  text?(text: string, start: number, end: number): void;
};

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** Text with its character and entity references read: &lt; &#65; &#x41; (unknown names are kept as written). */
export function xmlDecode(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body] ?? whole;
  });
}

/** Reads a document once, calling the handlers in order. Throws XmlSyntaxError for broken markup. */
export function xmlScan(text: string, handlers: XmlHandlers) {
  const scopes: Scope[] = [new Map([['xml', XML_NS]])];
  const open: string[] = [];
  let at = 0;
  const length = text.length;
  // A byte-order mark may start the text.
  if (text.charCodeAt(0) === 0xfeff) at = 1;
  while (at < length) {
    const lt = text.indexOf('<', at);
    const end = lt < 0 ? length : lt;
    if (end > at) {
      if (open.length) handlers.text?.(xmlDecode(text.slice(at, end)), at, end);
      else if (text.slice(at, end).trim()) throw new XmlSyntaxError('There is text outside the document element.', at);
    }
    if (lt < 0) break;
    at = lt;
    const next = text.charCodeAt(at + 1);
    if (next === 63 /* ? */) {
      const close = text.indexOf('?>', at + 2);
      if (close < 0) throw new XmlSyntaxError('A processing instruction is not closed.', at);
      at = close + 2;
      continue;
    }
    if (next === 33 /* ! */) {
      if (text.startsWith('<!--', at)) {
        const close = text.indexOf('-->', at + 4);
        if (close < 0) throw new XmlSyntaxError('A comment is not closed.', at);
        at = close + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', at)) {
        const close = text.indexOf(']]>', at + 9);
        if (close < 0) throw new XmlSyntaxError('A CDATA section is not closed.', at);
        if (!open.length) throw new XmlSyntaxError('There is text outside the document element.', at);
        handlers.text?.(text.slice(at + 9, close), at, close + 3);
        at = close + 3;
        continue;
      }
      // <!DOCTYPE …> and anything else beginning with <!: refused, so no entity can be defined.
      throw new XmlSyntaxError('Document type declarations are not read.', at);
    }
    if (next === 47 /* / */) {
      const close = text.indexOf('>', at + 2);
      if (close < 0) throw new XmlSyntaxError('An end tag is not closed.', at);
      const name = text.slice(at + 2, close).trim();
      const expected = open.pop();
      if (expected !== name) throw new XmlSyntaxError(`The end tag </${name}> does not match <${expected ?? ''}>.`, at);
      const scope = scopes.pop()!;
      const colon = name.indexOf(':');
      const prefix = colon < 0 ? '' : name.slice(0, colon);
      handlers.close?.(colon < 0 ? name : name.slice(colon + 1), scope.get(prefix) ?? '', at, close + 1);
      at = close + 1;
      continue;
    }
    // A start tag: the name, then attributes, then > or />.
    let cursor = at + 1;
    while (cursor < length && !isSpace(text.charCodeAt(cursor)) && text[cursor] !== '>' && text[cursor] !== '/') cursor++;
    const name = text.slice(at + 1, cursor);
    if (!name) throw new XmlSyntaxError('A tag has no name.', at);
    const attrs: Record<string, string> = {};
    let empty = false;
    for (;;) {
      while (cursor < length && isSpace(text.charCodeAt(cursor))) cursor++;
      if (cursor >= length) throw new XmlSyntaxError(`The tag <${name}> is not closed.`, at);
      const char = text[cursor];
      if (char === '>') { cursor++; break; }
      if (char === '/') {
        if (text[cursor + 1] !== '>') throw new XmlSyntaxError(`The tag <${name}> is not closed.`, at);
        empty = true; cursor += 2; break;
      }
      const nameStart = cursor;
      while (cursor < length && text[cursor] !== '=' && !isSpace(text.charCodeAt(cursor)) && text[cursor] !== '>' && text[cursor] !== '/') cursor++;
      const attrName = text.slice(nameStart, cursor);
      while (cursor < length && isSpace(text.charCodeAt(cursor))) cursor++;
      if (text[cursor] !== '=') throw new XmlSyntaxError(`The attribute ${attrName} has no value.`, nameStart);
      cursor++;
      while (cursor < length && isSpace(text.charCodeAt(cursor))) cursor++;
      const quote = text[cursor];
      if (quote !== '"' && quote !== "'") throw new XmlSyntaxError(`The value of ${attrName} is not in quotes.`, cursor);
      const valueEnd = text.indexOf(quote, cursor + 1);
      if (valueEnd < 0) throw new XmlSyntaxError(`The value of ${attrName} is not closed.`, cursor);
      // Attribute values normalise tabs and line breaks to spaces (character references keep them).
      attrs[attrName] = xmlDecode(text.slice(cursor + 1, valueEnd).replace(/[\t\n\r]/g, ' '));
      cursor = valueEnd + 1;
    }
    // Namespace declarations on this element apply to it and its content.
    const parent = scopes[scopes.length - 1];
    let scope: Scope = parent;
    for (const attrName in attrs) {
      if (attrName === 'xmlns' || attrName.startsWith('xmlns:')) {
        if (scope === parent) scope = new Map(parent);
        (scope as Map<string, string>).set(attrName === 'xmlns' ? '' : attrName.slice(6), attrs[attrName]);
      }
    }
    const colon = name.indexOf(':');
    const prefix = colon < 0 ? '' : name.slice(0, colon);
    const ns = scope.get(prefix);
    if (prefix && ns === undefined) throw new XmlSyntaxError(`The prefix ${prefix} is not declared.`, at);
    handlers.open?.({ name, local: colon < 0 ? name : name.slice(colon + 1), ns: ns ?? '', attrs, empty, scope, start: at, end: cursor });
    if (empty) {
      handlers.close?.(colon < 0 ? name : name.slice(colon + 1), ns ?? '', cursor, cursor);
    } else {
      open.push(name);
      scopes.push(scope);
    }
    at = cursor;
  }
  if (open.length) throw new XmlSyntaxError(`The element <${open[open.length - 1]}> is not closed.`, length);
}
const isSpace = (code: number) => code === 32 || code === 9 || code === 10 || code === 13;

/** An element of a light tree. */
export type XmlElement = {
  name: string; local: string; ns: string;
  attrs: Readonly<Record<string, string>>;
  scope: Scope;
  children: XmlElement[];
  /** The element's own text (text directly inside it, joined). */
  text: string;
};

/** An element that knows where it stands in its text: its start tag (start to openEnd) and its end tag (closeStart to
 * end). For an element written as <name/>, openEnd, closeStart and end are the same place. */
export type XmlSourceElement = Omit<XmlElement, 'children'> & { children: XmlSourceElement[]; start: number; openEnd: number; closeStart: number; end: number };

/** A whole (small) document as a tree; returns its document element. */
export function xmlTree(text: string): XmlSourceElement {
  const stack: XmlSourceElement[] = [];
  let root: XmlSourceElement | null = null;
  xmlScan(text, {
    open(element) {
      const node: XmlSourceElement = { name: element.name, local: element.local, ns: element.ns, attrs: element.attrs, scope: element.scope, children: [], text: '', start: element.start, openEnd: element.end, closeStart: element.end, end: element.end };
      if (stack.length) stack[stack.length - 1].children.push(node); else root = node;
      stack.push(node);
    },
    close(_local, _ns, start, end) { const node = stack.pop()!; node.closeStart = start; node.end = end; },
    text(value) { if (stack.length) stack[stack.length - 1].text += value; },
  });
  if (!root) throw new XmlSyntaxError('The document has no element.', 0);
  return root;
}

/** The first child with this local name (and namespace, when given). */
export const xmlChild = <T extends { children: T[]; local: string; ns: string }>(element: T | undefined, local: string, ns?: string): T | undefined =>
  element?.children.find(child => child.local === local && (ns === undefined || child.ns === ns));
/** Every child with this local name (and namespace, when given). */
export const xmlChildren = <T extends { children: T[]; local: string; ns: string }>(element: T | undefined, local: string, ns?: string): T[] =>
  element?.children.filter(child => child.local === local && (ns === undefined || child.ns === ns)) ?? [];
/** An attribute in a namespace (r:id is the id attribute in the relationships namespace, whatever its prefix). */
export function xmlAttrNs(element: Pick<XmlOpen, 'attrs' | 'scope'>, ns: string, local: string): string | undefined {
  for (const name in element.attrs) {
    const colon = name.indexOf(':');
    if (colon < 0 || name.slice(colon + 1) !== local) continue;
    if (element.scope.get(name.slice(0, colon)) === ns) return element.attrs[name];
  }
  return undefined;
}
// ---------- writing ----------
/** Characters XML 1.0 cannot hold at all (control characters, U+FFFE/U+FFFF, half surrogate pairs). */
export const XML_FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/** Element text, escaped (characters XML cannot hold are left out: callers that must keep them escape them first). */
export const xmlEscapeText = (text: string) => text.replace(XML_FORBIDDEN, '').replace(/[<>&]/g, char => (char === '<' ? '&lt;' : char === '>' ? '&gt;' : '&amp;'));
/** An attribute value, escaped; tabs and line breaks become character references so they survive reading. */
export const xmlEscapeAttr = (text: string) => text.replace(XML_FORBIDDEN, '').replace(/[<>&"\t\n\r]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' }[char] as string));

// ---------- changing a text in place ----------
/** One change of a text: the characters from start to end become `text`. */
export type XmlEdit = { start: number; end: number; text: string };
/** A text with its changes made; everything between them stays character for character. Changes may not overlap; two at
 * one place are written in the order given. */
export function applyXmlEdits(source: string, edits: readonly XmlEdit[]): string {
  if (!edits.length) return source;
  const sorted = edits.map((edit, order) => ({ edit, order })).sort((a, b) => a.edit.start - b.edit.start || a.edit.end - b.edit.end || a.order - b.order);
  const out: string[] = [];
  let at = 0;
  for (const { edit } of sorted) {
    if (edit.start < at || edit.end < edit.start) throw new Error('Two changes of one file part overlap.');
    out.push(source.slice(at, edit.start), edit.text);
    at = edit.end;
  }
  out.push(source.slice(at));
  return out.join('');
}
/** A start tag with some attributes set (a value) or taken away (null); the others stay as written. */
export function xmlTagWith(tag: string, changes: Record<string, string | number | null>): string {
  let out = tag;
  for (const [name, value] of Object.entries(changes)) {
    const own = new RegExp(`\\s${name.replace(/[.:]/g, '\\$&')}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
    if (value === null) out = out.replace(own, '');
    else {
      const written = ` ${name}="${xmlEscapeAttr(String(value))}"`;
      out = own.test(out) ? out.replace(own, () => written) : out.replace(/\s*(\/?>)$/, (_whole, close: string) => written + close);
    }
  }
  return out;
}
