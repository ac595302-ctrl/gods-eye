import DOMPurify from 'dompurify';

const READER_ALLOWED_TAGS = [
  'a', 'article', 'b', 'blockquote', 'br', 'code', 'div', 'em', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre',
  'section', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
];

const READER_ALLOWED_ATTR = [
  'alt', 'class', 'colspan', 'href', 'rel', 'rowspan', 'src', 'target', 'title',
];

function safeMailStyle(raw: string): string {
  const rules: string[] = [];
  for (const declaration of raw.split(';').slice(0, 40)) {
    const separator = declaration.indexOf(':');
    if (separator < 0) continue;
    const property = declaration.slice(0, separator).trim().toLowerCase();
    const value = declaration.slice(separator + 1).trim().toLowerCase();
    if (/[\\@]/.test(value) || /(?:url|var|expression|import)\s*\(/i.test(value)) continue;
    const color = /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{1,20})$/i;
    const lengths = /^(?:\d{1,3}(?:\.\d+)?(?:px|pt|em|rem|%)|0)(?:\s+(?:\d{1,3}(?:\.\d+)?(?:px|pt|em|rem|%)|0)){0,3}$/i;
    const safe = (property === 'color' || property === 'background-color' || property === 'border-color') ? color.test(value)
      : (property === 'padding' || property === 'margin' || property === 'border-width') ? lengths.test(value)
      : (property === 'font-size' || property === 'line-height') ? lengths.test(value) && !value.includes(' ')
      : (property === 'width' || property === 'max-width') ? /^(?:\d{1,3}(?:\.\d+)?(?:px|%)|1000px)$/.test(value)
      : property === 'text-align' ? /^(?:left|right|center|justify|start|end)$/.test(value)
      : property === 'vertical-align' ? /^(?:top|middle|bottom|baseline)$/.test(value)
      : property === 'font-weight' ? /^(?:normal|bold|[1-9]00)$/.test(value)
      : property === 'font-style' ? /^(?:normal|italic)$/.test(value)
      : property === 'text-decoration' ? /^(?:none|underline|line-through)$/.test(value)
      : property === 'border-collapse' ? /^(?:collapse|separate)$/.test(value)
      : false;
    if (safe) rules.push(`${property}: ${value}`);
  }
  return rules.join('; ');
}

/** Public news media only; Gmail remains opt-in through its separate path. */
export function publicReaderImageUrl(raw: string): string | null {
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    const host = url.hostname.toLowerCase().replace(/\.+$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) return null;
    // Literal IPs (including normalized integer/IPv6 forms) and local names are
    // not publisher media. This is not a server fetch/proxy or a DNS allowlist.
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(host)) return null;
    return url.href;
  } catch { return null; }
}

function ensureReaderLinkSafety(html: string, allowRemoteImages = false) {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('a, img').forEach((node) => {
    const tagName = node.tagName?.toLowerCase();
    if (tagName === 'a') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
      const href = node.getAttribute('href') || '';
      if (/^\s*(javascript|vbscript|data):/i.test(href)) {
        node.removeAttribute('href');
      }
    }
    if (tagName === 'img') {
      for (const dimension of ['width', 'height']) {
        const raw = node.getAttribute(dimension) || '';
        if (!/^\d{1,4}$/.test(raw) || Number(raw) < 1 || Number(raw) > 4096) node.removeAttribute(dimension);
      }
      const src = node.getAttribute('src') || '';
      if (allowRemoteImages) {
        const publicUrl = publicReaderImageUrl(src);
        if (publicUrl) {
          // Public legacy stories often embed HTTP CDN URLs. The app's CSP
          // correctly permits only HTTPS remote images; prefer the same asset
          // over TLS, retaining the observed URL for guarded HTTP-only recovery.
          const preferred = new URL(publicUrl);
          if (preferred.protocol === 'http:') { node.setAttribute('data-original-public-src', publicUrl); preferred.protocol = 'https:'; }
          node.setAttribute('src', preferred.href);
          node.setAttribute('referrerpolicy', 'no-referrer');
          node.setAttribute('loading', 'lazy');
          node.setAttribute('decoding', 'async');
        } else node.remove();
        return;
      }
      if (/^\s*(?:https?:)?\/\//i.test(src)) {
        const originalAlt = node.getAttribute('alt')?.trim();
        node.removeAttribute('src');
        node.setAttribute('alt', originalAlt ? `[Remote image blocked] ${originalAlt}` : '[Remote image blocked]');
        node.setAttribute('title', 'Remote image blocked to prevent source tracking');
      }
    }
  });
  return template.innerHTML;
}

export function sanitizeReaderHtml(html: string, options: { allowRemoteImages?: boolean } = {}) {
  if (!html) return '';
  if (typeof window === 'undefined') return html;
  return ensureReaderLinkSafety(DOMPurify.sanitize(html, {
    ALLOWED_TAGS: READER_ALLOWED_TAGS,
    ALLOWED_ATTR: [...READER_ALLOWED_ATTR, 'width', 'height'],
    ALLOW_DATA_ATTR: false,
  }), options.allowRemoteImages);
}

/** Remote images are optional at the call site: they can contain sender tracking pixels. */
export function prepareGmailHtml(html: string, allowRemoteImages = false, failedImageSources: readonly string[] = [], readerMode = false, inlineImages: Record<string, string> = {}): { html: string; remoteImageCount: number } {
  if (!html || typeof window === 'undefined') return { html: '', remoteImageCount: 0 };
  const sanitized = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: READER_ALLOWED_TAGS,
    ALLOWED_ATTR: [...READER_ALLOWED_ATTR, 'style'],
    ALLOW_DATA_ATTR: false,
  });
  const template = document.createElement('template');
  template.innerHTML = sanitized;
  template.content.querySelectorAll('[style]').forEach((node) => {
    if (readerMode) { node.removeAttribute('style'); return; }
    const style = safeMailStyle(node.getAttribute('style') || '');
    if (style) node.setAttribute('style', style);
    else node.removeAttribute('style');
  });
  template.content.querySelectorAll('a').forEach((link) => {
    const rawHref = link.getAttribute('href') || '';
    const href = rawHref.startsWith('//') ? `https:${rawHref}` : rawHref;
    if (!/^https?:\/\//i.test(href) && !/^mailto:/i.test(href)) link.removeAttribute('href');
    else link.setAttribute('href', href);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  });
  let remoteImageCount = 0;
  template.content.querySelectorAll('img').forEach((img) => {
    const rawSrc = img.getAttribute('src') || '';
    const src = rawSrc.startsWith('//') ? `https:${rawSrc}` : rawSrc;
    if (/^cid:/i.test(src)) {
      const local = inlineImages[src.slice(4)];
      if (local && /^\/api\/connectors\/gmail\/messages\/[A-Za-z0-9_-]+\/parts\/[0-9.]+\?inline=1$/.test(local)) { img.setAttribute('src', local); img.setAttribute('loading', 'lazy'); }
      else img.remove();
      return;
    }
    if (/^https:\/\//i.test(src)) {
      remoteImageCount += 1;
      if (allowRemoteImages && !failedImageSources.includes(src)) {
        img.setAttribute('src', src);
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.setAttribute('loading', 'lazy');
        img.setAttribute('decoding', 'async');
        img.setAttribute('alt', (img.getAttribute('alt') || 'Email image').slice(0, 120));
      } else {
        img.remove();
      }
    } else if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(src)) {
      img.remove();
    }
  });
  if (readerMode) template.content.querySelectorAll('table, tbody, thead, tr, td, th').forEach((node) => {
    const replacement = document.createElement('div');
    while (node.firstChild) replacement.appendChild(node.firstChild);
    node.replaceWith(replacement);
  });
  return { html: template.innerHTML, remoteImageCount };
}

export function sanitizeGmailHtml(html: string): string {
  return prepareGmailHtml(html).html;
}
