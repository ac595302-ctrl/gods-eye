import { type Page } from '@playwright/test';
export type C = { key: string; name: string; role: string; x: number; y: number; w: number; h: number; inShell: boolean; flags: string[]; group: string; disabled: boolean; expanded: string; state: string };
export const inventory = (page: Page) => page.evaluate(() => {
  const vis = (el: Element) => { const s = getComputedStyle(el), r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > .05; };
  const nameOf = (el: Element) => { const l = el.getAttribute('aria-labelledby'); const by = l ? l.split(/\s+/).map(i => document.getElementById(i)?.textContent || '').join(' ') : ''; const lab = (el as HTMLInputElement).labels?.[0]?.textContent || ''; return (el.getAttribute('aria-label') || by || (/(INPUT|SELECT|TEXTAREA)/.test(el.tagName) ? lab || (el as HTMLInputElement).placeholder : el.textContent) || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 90); };
  const out: any[] = [], seen: Record<string, number> = {}, els: Record<string, Element> = (window as any).__els = {};
  for (const el of document.querySelectorAll('button,a[href],input:not([type=hidden]):not([type=file]),select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=switch],[role=radio],[role=checkbox],[role=option],[role=slider],[role=combobox],[contenteditable=true]')) {
    if (!vis(el)) continue; const r = el.getBoundingClientRect(); const role = el.getAttribute('role') || el.tagName.toLowerCase() + ((el as HTMLInputElement).type && el.tagName === 'INPUT' ? ':' + (el as HTMLInputElement).type : ''); const name = nameOf(el), flags: string[] = [];
    if (!name) flags.push('NONAME');
    // a scroll parent hides what is outside it
    let clipped = false, scrollable = false; for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowY + s.overflowX)) scrollable = true; if (s.overflow !== 'visible') { const b = p.getBoundingClientRect(); if (r.right < b.left + 2 || r.left > b.right - 2 || r.bottom < b.top + 2 || r.top > b.bottom - 2) clipped = true; else if (!scrollable && (r.right > b.right + 3 || r.left < b.left - 3 || r.bottom > b.bottom + 3 || r.top < b.top - 3)) flags.push('CUT-BOX'); } }
    const inline = getComputedStyle(el).display === 'inline';
    const hits = (dx: number, dy: number) => { const t = document.elementFromPoint(r.left + r.width / 2 + dx, r.top + r.height / 2 + dy); return !t || el.contains(t) || !!(el as HTMLInputElement).labels?.[0]?.contains(t) || (/(INPUT|SELECT|TEXTAREA)/.test(el.tagName) && !!t.contains(el) && !!t.closest('label,form,.ge-field,[class*=search],[class*=field]')); };
    if (!clipped && !inline && !/checkbox|radio|slider|range/.test(role) && (r.width < 24 || r.height < 24) && !(hits(0, 11.5) && hits(0, -11.5) && hits(11.5, 0) && hits(-11.5, 0))) flags.push(`SMALL ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (!scrollable && (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1)) flags.push('OUT-OF-WINDOW');
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2; const top = document.elementFromPoint(cx, cy);
    if (!clipped && cx > 0 && cy > 0 && cx < innerWidth && cy < innerHeight && top && !el.contains(top) && !top.contains(el) && !(el as HTMLInputElement).labels?.[0]?.contains(top)) flags.push('COVERED by ' + ((top as HTMLElement).className?.toString?.() || top.tagName).slice(0, 40));
    if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'hidden' && el.textContent && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) flags.push('CUT-TEXT');
    const group = el.tagName + '.' + (el.getAttribute('class') || '').split(/\s+/).slice(0, 3).join('.') + '<' + (el.parentElement?.getAttribute('class') || '').split(/\s+/)[0];
    const base = role + '|' + name; seen[base] = (seen[base] || 0) + 1;
    els[base + (seen[base] > 1 ? '#' + seen[base] : '')] = el; out.push({ key: base + (seen[base] > 1 ? '#' + seen[base] : ''), name, role, x: cx, y: cy, w: Math.round(r.width), h: Math.round(r.height), clipped, inShell: !!el.closest('aside.sidebar,[class*="app-sidebar"],nav[aria-label*="Main" i],.sidebar-shell') || (r.left < 200 && !!el.closest('[class*="sidebar"]')), flags, group, disabled: (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true', expanded: el.getAttribute('aria-expanded') || '', state: [el.getAttribute('aria-pressed'), el.getAttribute('aria-selected'), el.getAttribute('aria-current'), el.getAttribute('aria-checked')].filter(Boolean).join(',') });
  }
  return out;
}) as Promise<(C & { clipped: boolean })[]>;
export const textFaults = (page: Page) => page.evaluate(() => { const out: string[] = []; const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const done = new Set<Element>();
  while (walker.nextNode()) { const el = walker.currentNode.parentElement; if (!el || done.has(el) || !walker.currentNode.textContent?.trim()) continue; done.add(el); const s = getComputedStyle(el), r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || s.visibility === 'hidden') continue; const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 70);
    if (el.scrollWidth > el.clientWidth + 2 && s.overflowX === 'hidden' && s.display !== 'inline' && el.clientWidth > 8) out.push(`CUT "${text}" .${(el.getAttribute('class') || el.tagName).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    if (s.webkitLineClamp && s.webkitLineClamp !== 'none') out.push('CLAMP "' + text + '"');
    if (/\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/.test(text)) out.push('BADTEXT "' + text + '"');
    if (parseFloat(s.fontSize) < 10.5) out.push(`TINY ${s.fontSize} "${text}"`);
    const range = document.createRange(); range.selectNodeContents(walker.currentNode); const b = range.getBoundingClientRect(); let scroll = false; for (let p: Element | null = el; p; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX + getComputedStyle(p).overflowY)) { scroll = true; break; }
    if (!scroll && b.width && (b.right > innerWidth + 2)) out.push('TEXT-OUT "' + text + '"');
  } return [...new Set(out)].slice(0, 40); });
