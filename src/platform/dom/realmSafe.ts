/**
 * DOM checks that hold for nodes of any window.
 *
 * A feature window moved out to its own OS window is drawn by this page into the other window's document. Its nodes
 * belong to that window: `node instanceof HTMLElement` (this window's HTMLElement) is false for them. These checks read
 * the node itself instead.
 */
export function isNode(value: unknown): value is Node {
  return !!value && typeof value === 'object' && typeof (value as Node).nodeType === 'number' && typeof (value as Node).nodeName === 'string';
}

export function isElement(value: unknown): value is Element {
  return isNode(value) && value.nodeType === 1;
}

export function isHTMLElement(value: unknown): value is HTMLElement {
  return isElement(value) && value.namespaceURI === 'http://www.w3.org/1999/xhtml';
}

/** An HTML element with this tag name (lower case), for example `isTag(target, 'input')`. */
export function isTag<K extends keyof HTMLElementTagNameMap>(value: unknown, tag: K): value is HTMLElementTagNameMap[K] {
  return isHTMLElement(value) && value.localName === tag;
}

/** A text field, a text area, a select or editable text: keys typed there are text, not shortcuts. */
export function isEditableTarget(value: unknown): boolean {
  if (!isHTMLElement(value)) return false;
  return value.isContentEditable || value.localName === 'input' || value.localName === 'textarea' || value.localName === 'select';
}
