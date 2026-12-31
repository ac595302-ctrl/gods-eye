import DOMPurify from 'dompurify';
import type { ResearchCitation } from '../../../shared/externalResearch';
import { SCENE_CSS_BYTES, SCENE_ELEMENTS, SCENE_HTML_BYTES } from '../../../shared/researchScene';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';
import { plainLabel } from './plainLabel';
import { houseCss, houseHues } from './sceneHouseCss';

const tags = ['a','main','section','article','aside','header','footer','nav','div','span','p','small','strong','em','b','i','h1','h2','h3','h4','ol','ul','li','dl','dt','dd','figure','figcaption','blockquote','br','hr','table','thead','tbody','tr','td','th','caption','details','summary','button','label','input','select','option','textarea','img','style','svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','title','desc','defs','linearGradient','radialGradient','stop','clipPath','marker','pattern'];
const attrs = ['href','class','id','style','role','tabindex','title','type','value','min','max','step','checked','selected','disabled','for','placeholder','maxlength','aria-label','aria-pressed','aria-expanded','viewBox','xmlns','width','height','x','y','x1','x2','y1','y2','cx','cy','r','rx','ry','d','fill','fill-rule','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','opacity','fill-opacity','stroke-opacity','stroke-dashoffset','stroke-miterlimit','vector-effect','dominant-baseline','alignment-baseline','dx','dy','gradientUnits','gradientTransform','clipPathUnits','transform','text-anchor','font-size','font-weight','preserveAspectRatio','points','offset','stop-color','stop-opacity','colspan','rowspan','alt','data-scene-event','data-scene-value','data-scene-source','data-scene-media','data-scene-world-land','data-scene-world-relief','data-scene-map-pan','data-tip','clip-path','marker-start','marker-mid','marker-end','markerWidth','markerHeight','markerUnits','refX','refY','orient','patternUnits','patternContentUnits','patternTransform','paint-order','font-style'];

/** No model URLs, executable handlers, imports, forms or application DOM access. */
export function sanitizeSceneMarkup(html: string, citations: ResearchCitation[]) {
  if (new TextEncoder().encode(html).length > SCENE_HTML_BYTES) throw Error('Scene markup exceeds 192 KB.');
  if(/<foreignobject\b/i.test(html))throw Error('SVG foreignObject is unsupported. Use keyboard-focusable SVG groups or ordinary HTML controls; this scene was not certified.');
  // DOMPurify correctly removes IDs such as "focus" that collide with DOM
  // properties. Retain the associated field's accessible name before that
  // protection runs. Parsing into a template is inert; this markup is never
  // mounted and still passes the complete sanitizer below.
  const authored = document.createElement('template'); authored.innerHTML = html;
  const fields = Array.from(authored.content.querySelectorAll('input,select,textarea'));
  const originalIds = new Map(fields.map(field => [field, field.id]));
  const usedIds = new Set(Array.from(authored.content.querySelectorAll('[id]'), node => node.id));
  const form = document.createElement('form');
  for (const label of authored.content.querySelectorAll('label[for]')) {
    const matches = fields.filter(field => originalIds.get(field) && originalIds.get(field) === label.getAttribute('for'));
    if (matches.length !== 1) continue;
    const field = matches[0];
    if (field.id in document || field.id in form) {
      let index = fields.indexOf(field), id = `ge-field-${index}`;
      while (usedIds.has(id)) id = `ge-field-${++index}`;
      field.id = id; usedIds.add(id);
    }
    label.setAttribute('for', field.id);
    if (!field.hasAttribute('aria-label') && label.textContent?.trim()) field.setAttribute('aria-label', label.textContent.trim().slice(0, 300));
  }
  const sanitized = DOMPurify.sanitize(authored.innerHTML, { ALLOWED_TAGS: tags, ALLOWED_ATTR: attrs, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    // These are inert bounded event payloads, not URLs. DOMPurify otherwise
    // removes namespaced IDs such as node:pilot as unknown URI schemes.
    ADD_URI_SAFE_ATTR:['data-scene-value','data-tip'], FORCE_BODY: true });
  const template = document.createElement('template'); template.innerHTML = sanitized;
  // Native web research returns URLs to the model, while its W* display IDs are
  // host-owned. Resolve only an exact current public receipt (ignoring its page
  // fragment). No model-authored href survives into the networkless frame.
  const publicPage = (value: string) => {
    const safe=researchOutputUrl(value);if(!safe)return null;
    const url=new URL(safe);url.hash='';return url.href;
  };
  const publicReceipts=new Map<string,string>();
  for(const citation of citations){const page=citation.provider==='news'&&citation.url?publicPage(citation.url):null;if(page&&!publicReceipts.has(page))publicReceipts.set(page,citation.id);}
  for(const link of template.content.querySelectorAll('a')){
    const page=publicPage(link.getAttribute('href')||'');
    const receipt=page&&publicReceipts.get(page);
    const replacement=document.createElement(receipt?'button':'span');
    for(const name of ['class','style','title','aria-label'])if(link.hasAttribute(name))replacement.setAttribute(name,link.getAttribute(name)!);
    if(receipt){replacement.setAttribute('type','button');replacement.setAttribute('data-scene-source',receipt);}
    replacement.append(...Array.from(link.childNodes));link.replaceWith(replacement);
  }
  const nodes = template.content.querySelectorAll('*');
  if (nodes.length > SCENE_ELEMENTS) throw Error('Scene exceeds the 3,000-element rendering budget.');
  const ids = new Set(citations.map(item => item.id));
  const safeCss = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?:animation[\w-]*|transition[\w-]*|(?:backdrop-)?filter|will-change)\s*:[^;}]+[;]?/gi, '').replace(/@import[^;]+;?/gi, '').replace(/url\(\s*(?!#[A-Za-z0-9_-]+\s*\))[^)]*\)/gi, 'none');
  const houseStyle = (css: string) => houseCss(safeCss(css));
  let cssBytes = 0;
  for (const node of nodes) {
    if(node.hasAttribute('data-scene-map-pan') && (node.tagName.toLowerCase()!=='svg' || node.getAttribute('data-scene-map-pan')!=='true' || !node.querySelector('g[data-scene-world-land]')))node.removeAttribute('data-scene-map-pan');
    node.removeAttribute('href');
    if(node.hasAttribute('data-scene-source')&&!ids.has(node.getAttribute('data-scene-source')||'')){
      const page=publicPage(node.getAttribute('data-scene-source')||'');const receipt=page&&publicReceipts.get(page);
      if(receipt)node.setAttribute('data-scene-source',receipt);
    }
    for (const attribute of ['data-scene-source', 'data-scene-media']) {
      if (node.hasAttribute(attribute) && !ids.has(node.getAttribute(attribute) || '')) node.removeAttribute(attribute);
    }
    if (node.hasAttribute('data-scene-event') && !/^[A-Za-z0-9:_-]{1,100}$/.test(node.getAttribute('data-scene-event') || '')) node.removeAttribute('data-scene-event');
    if ((node.getAttribute('data-scene-value') || '').length > 2000) node.removeAttribute('data-scene-value');
    if ((node.getAttribute('data-tip') || '').length > 300) node.setAttribute('data-tip', node.getAttribute('data-tip')!.slice(0, 300));
    // A paint, clip or arrow names a part of this drawing, never an address.
    for (const attribute of ['fill', 'stroke', 'clip-path', 'marker-start', 'marker-mid', 'marker-end']) if (/url\((?!\s*['"]?#[\w-]+['"]?\s*\))/i.test(node.getAttribute(attribute) || '')) node.removeAttribute(attribute);
    if (node.tagName.toLowerCase() === 'input' && !['text','search','range','number','checkbox','radio'].includes(node.getAttribute('type') || 'text')) node.setAttribute('type', 'text');
    if (node.matches('input,textarea')) node.setAttribute('maxlength', '2000');
    if (node.matches('button')) node.setAttribute('type', 'button');
    // Interactive SVGs are groups, not flattened images: their named node
    // controls must remain exposed to assistive technology. Static plots keep
    // the author's image semantics.
    if(node.tagName.toLowerCase()==='svg'&&node.getAttribute('role')==='img'&&node.querySelector('[data-scene-event],[data-scene-source]'))node.setAttribute('role','group');
    if (node.hasAttribute('style')) { const css = houseStyle(node.getAttribute('style') || ''); cssBytes += css.length; node.setAttribute('style', css); }
    if (node.tagName.toLowerCase() === 'style') { const css = houseStyle(node.textContent || ''); cssBytes += css.length; node.textContent = css; }
  }
  // A layer that lies behind or over the words (connecting lines, for example) has its place from the drawing. In a box of its
  // own that box has no height, and its soft edge then hides the whole layer.
  const layers = new Set([...template.content.querySelectorAll('style')].flatMap(sheet => [...(sheet.textContent || '').matchAll(/\.([\w-]+)\s*\{[^}]*position\s*:\s*(?:absolute|fixed)/gi)].map(match => match[1])));
  const isLayer = (svg: Element) => /position\s*:\s*(?:absolute|fixed)/i.test(svg.getAttribute('style') || '') || [...svg.classList].some(name => layers.has(name));
  // A drawing stands on the page: a rectangle that only paints its whole ground, and a type of its own, go.
  for (const svg of template.content.querySelectorAll('svg')) {
    const [left, top, width, height] = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), ground = svg.querySelector(':scope > rect, :scope > g:first-child > rect:first-child');
    const size = (name: string, whole: number) => { const value = ground?.getAttribute(name) || ''; return value.endsWith('%') ? Number.parseFloat(value) / 100 * whole : Number(value || 0); };
    // A drawing sets the size of its words itself (25 Dec 2026: the kit wrote 13 px over each one), but none too small to read.
    if (width >= 300) for (const words of [svg, ...svg.querySelectorAll('[font-size]')]) { const size = words.getAttribute('font-size'); if (size && /^\d+(?:\.\d+)?(?:px)?$/.test(size) && Number.parseFloat(size) < 11.5) words.setAttribute('font-size', '12'); }
    // Words in a drawing keep a readable size: it may grow a little in a wide answer, and in a narrow one it scrolls.
    // A map and a very small box have units of their own.
    // The frame keeps each svg inside its parent: a layer that is wider than its column would shrink away from its words.
    if (isLayer(svg)) { const own = svg.getAttribute('style') || ''; if (!/max-width/i.test(own)) svg.setAttribute('style', `${own.replace(/;?\s*$/, own.trim() ? ';' : '')}max-width:none`); }
    if (width >= 340 && !svg.querySelector('[data-scene-world-land]') && !svg.parentElement?.closest('svg,button') && !isLayer(svg)) {
      const place = document.createElement('div'); place.className = 'ge-scroll'; place.setAttribute('style', `--w:${Math.round(width)}`);
      svg.replaceWith(place); place.append(svg);
    }
    if (ground && width && height && !ground.previousElementSibling && !ground.hasAttribute('data-scene-event') && size('width', width) >= width * 0.97 && size('height', height) >= height * 0.97 && size('x', width) <= (left || 0) + width * 0.02 && size('y', height) <= (top || 0) + height * 0.02) ground.remove();
  }
  for (const node of template.content.querySelectorAll('[font-family]')) node.removeAttribute('font-family');
  // Words carry the meaning: a picture sign in front of a label goes.
  const words = document.createTreeWalker(template.content, 4 /* text */);
  while (words.nextNode()) { const word = words.currentNode; if (word.parentElement?.closest('style') || !word.textContent?.trim()) continue; const plain = plainLabel(word.textContent); if (plain !== word.textContent) word.textContent = plain; }
  // A source button with only an id ("[C1]") tells a reader nothing: it gets the name of its source.
  const bare = (button: Element) => (button.textContent || '').trim();
  for (const button of [...template.content.querySelectorAll('button[data-scene-source]')].filter(item => !item.children.length && (bare(item) === item.getAttribute('data-scene-source') || /^\[[A-Z]?\d{1,3}\]$/.test(bare(item))))) {
    const source = citations.find(item => item.id === button.getAttribute('data-scene-source')), name = (source?.author || source?.title || '').trim();
    if (!name) continue;
    const gap = button.previousSibling?.nodeType === 3 ? button.previousSibling.textContent || '' : '';
    const next = button.previousElementSibling?.matches('button[data-scene-source]') && !/[\p{L}\d]/u.test(gap);
    if (next && !gap.trim()) { if (gap) button.previousSibling!.textContent = ', '; else button.before(', '); }
    button.textContent = next || /\bsources?\s*:?\s*$/i.test(gap) ? name : `Source: ${name}`;
  }
  if (cssBytes > SCENE_CSS_BYTES) throw Error('Scene exceeds the stylesheet budget.');
  return houseHues(template.innerHTML);
}
