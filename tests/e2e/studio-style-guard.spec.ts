import { expect, test, type Page } from '@playwright/test';
import { previewStudioAi, scriptStudioAi } from './helpers/studioAiFixture';

/**
 * Style-guard contract for Report Studio editors (docs/CLOUD_AGENT_UI_CLEANUP_2026-12-09.md §6.3).
 * The Sheet editor is the single design reference. Every threshold here is fixed and must never be loosened:
 *  - Toolbar controls <= 28 px height, font-size <= 12.5 px (header/menubar controls except title <= 12.5 px).
 *  - No button text wraps onto two lines.
 *  - No element inside an editor has background-color with HSL saturation > 45% and lightness > 25%
 *    (explicit allowlist only for selection highlight, sheet grid cell swatches, and theme color swatches).
 *  - No box-shadow blur > 8 px on controls (buttons, inputs, selects, summaries, menuitems).
 *  - No visible text node matches internal IDs, tool names, or schema identifiers.
 *  - No text-overflow: ellipsis or -webkit-line-clamp.
 *  - No cut-off text (scrollWidth > clientWidth with overflow-x: hidden).
 *  - Sheet, Document, and Deck menu rows match height within 1 px, and tool rows match height within 1 px.
 */

test.beforeEach(async ({ page }) => {
  // A notice can arrive after a page loads (a change left from the page before waits to sync): put it aside whenever
  // it covers what the test clicks, as studio-ai.spec.ts does.
  await page.addLocatorHandler(page.locator('.app-notification-stack .app-notification-dismiss').first(), async btn => {
    await btn.click({ timeout: 2_000 }).catch(() => undefined);
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname.endsWith('/research/engines')) {
      return route.fulfill({
        json: {
          engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low', 'medium'] }] }],
          scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
        },
      });
    }
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    if (url.pathname.includes('/research/')) return route.fulfill({ status: 503, json: { error: 'No research in style-guard fixture' } });
    return route.continue();
  });
  await scriptStudioAi(page);
});

async function dismissToasts(page: Page) {
  const dismiss = page.locator('.app-notification-dismiss, button[aria-label^="Dismiss"], .app-notification-stack button:has-text("Hide for now")');
  const count = await dismiss.count();
  for (let i = 0; i < count; i += 1) {
    await dismiss.first().click({ timeout: 1_500 }).catch(() => undefined);
  }
}

type AuditResult = {
  menuRowHeight: number;
  toolRowHeight: number;
  violations: string[];
};

async function auditEditorRoot(page: Page, rootSelector: string, label: string): Promise<AuditResult> {
  return page.evaluate(({ selector, name }) => {
    const root = document.querySelector<HTMLElement>(selector);
    if (!root) return { menuRowHeight: 0, toolRowHeight: 0, violations: [`${name}: root ${selector} not found`] };

    const violations: string[] = [];

    const rgbToHsl = (raw: string): { h: number; s: number; l: number; a: number } | null => {
      const m = raw.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)/i);
      if (!m) return null;
      const r = Number(m[1]) / 255;
      const g = Number(m[2]) / 255;
      const b = Number(m[3]) / 255;
      const a = m[4] === undefined ? 1 : Number(m[4]);
      if (a < 0.08) return null;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const l = (max + min) / 2;
      let s = 0;
      let h = 0;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
          case r: h = (g - b) / d + (g < b ? 6 : 0); break;
          case g: h = (b - r) / d + 2; break;
          case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
      }
      return { h: h * 360, s: s * 100, l: l * 100, a };
    };

    const isVisible = (el: HTMLElement): boolean => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0.5 && rect.height > 0.5;
    };

    const describe = (el: Element): string => {
      const tag = el.tagName.toLowerCase();
      const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      const txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 32);
      return `${tag}${cls}${txt ? `("${txt}")` : ''}`;
    };

    // Locate menu row and tool row (supports both old pre-cleanup classes and unified Sheet classes)
    const menuRow = root.querySelector<HTMLElement>('.ge-sheet-menubar, .ge-doc-head, .ge-deck-head');
    const toolRow = root.querySelector<HTMLElement>('.ge-sheet-tools, .ge-doc-toolbar, .ge-deck-toolbar');
    const menuRowHeight = menuRow ? Math.round(menuRow.getBoundingClientRect().height * 10) / 10 : 0;
    const toolRowHeight = toolRow ? Math.round(toolRow.getBoundingClientRect().height * 10) / 10 : 0;

    if (!menuRow) violations.push(`${name}: missing menu row`);
    if (!toolRow) violations.push(`${name}: missing tool row`);

    // 1. Toolbar control height <= 28px and font-size <= 12.5px
    if (toolRow) {
      const controls = toolRow.querySelectorAll<HTMLElement>('button, select, input, summary, [role="menuitem"]');
      for (const ctrl of controls) {
        if (!isVisible(ctrl)) continue;
        const rect = ctrl.getBoundingClientRect();
        const style = getComputedStyle(ctrl);
        const fs = parseFloat(style.fontSize);
        if (rect.height > 28.5) {
          violations.push(`${name} toolbar control taller than 28px (${rect.height.toFixed(1)}px): ${describe(ctrl)}`);
        }
        if (fs > 12.6) {
          violations.push(`${name} toolbar font-size > 12.5px (${fs.toFixed(1)}px): ${describe(ctrl)}`);
        }
      }
    }

    // Also check menubar controls: font-size <= 12.5px (title input excepted up to 14px)
    if (menuRow) {
      const controls = menuRow.querySelectorAll<HTMLElement>('button, select, summary, [role="menuitem"]');
      for (const ctrl of controls) {
        if (!isVisible(ctrl)) continue;
        // Skip items inside an open dropdown popover (those are menu items, not menubar buttons)
        if (ctrl.closest('.ge-sheet-menu, .ge-doc-menu-list, .ge-deck-menu-list')) continue;
        const style = getComputedStyle(ctrl);
        const fs = parseFloat(style.fontSize);
        if (fs > 12.6) {
          violations.push(`${name} menu-row font-size > 12.5px (${fs.toFixed(1)}px): ${describe(ctrl)}`);
        }
      }
    }

    // Walk all visible elements inside editor root
    const allEls = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))];
    const ALLOWED_SWATCH_RE = /\b(ge-sheet-swatch-bar|ge-sheet-cf-swatch|ge-sheet-palette-grid|ge-studio-theme-swatch|ge-deck-canvas|ge-deck-thumb-stage)\b/;
    const FORBIDDEN_TEXT_RE = /\b(?:doc-[0-9a-f]{8}|deck-[0-9a-f]{8}|set_cells|write_section|revise_paragraph|insert_live_table|insert_chart|add_citation|make_slide|apply_template|gods-eye\.[a-z]+\.v\d)\b/;

    for (const el of allEls) {
      if (!isVisible(el)) continue;
      const style = getComputedStyle(el);

      // 2. Button text wrapping check (single line box)
      if (el.tagName === 'BUTTON' || el.tagName === 'SUMMARY') {
        const textOnly = Array.from(el.childNodes)
          .filter(n => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0)
          .map(n => n.textContent!.trim())
          .join(' ');
        const spanText = Array.from(el.querySelectorAll<HTMLElement>('span')).filter(s => isVisible(s) && (s.textContent || '').trim().length > 0);
        const checkWrapping = (node: Node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = Array.from(range.getClientRects()).filter(r => r.width > 1 && r.height > 1);
          const distinctTops = new Set(rects.map(r => Math.round(r.top / 4)));
          if (distinctTops.size > 1) {
            violations.push(`${name} button text wraps to ${distinctTops.size} lines: ${describe(el)}`);
          }
        };
        if (textOnly) {
          for (const child of el.childNodes) {
            if (child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim()) checkWrapping(child);
          }
        }
        for (const sp of spanText) {
          // Ignore multi-line hint spans inside sheet Use-in menu
          if (sp.classList.contains('ge-sheet-menu-hint') || sp.classList.contains('ge-sheet-cf-words')) continue;
          checkWrapping(sp);
        }
      }

      // 3. Saturated filled colour blocks (HSL S > 45% and L > 25%)
      const isAllowedSwatch = Boolean(
        el.closest('.ge-sheet-palette-grid, .ge-sheet-cf-swatches, .ge-sheet-cf-presets, .ge-studio-theme-swatches, .ge-deck-slide-paper, .ge-deck-thumb-paper')
        || ALLOWED_SWATCH_RE.test(el.className || '')
        || el.classList.contains('ge-sheet-guide')
      );
      if (!isAllowedSwatch) {
        const hsl = rgbToHsl(style.backgroundColor);
        if (hsl && hsl.a >= 0.35 && hsl.s > 45 && hsl.l > 25) {
          violations.push(`${name} saturated background (${style.backgroundColor}, S=${hsl.s.toFixed(0)}% L=${hsl.l.toFixed(0)}%): ${describe(el)}`);
        }
      }

      // 4. Control box-shadow blur > 8px
      if (/^(BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName) || el.getAttribute('role')?.startsWith('menuitem')) {
        if (style.boxShadow && style.boxShadow !== 'none') {
          const shadows = style.boxShadow.split(/,(?![^(]*\))/);
          for (const sh of shadows) {
            const pxVals = sh.match(/-?[\d.]+px/g) ?? [];
            const blur = pxVals[2] ? parseFloat(pxVals[2]) : 0;
            if (blur > 8.1) {
              violations.push(`${name} control box-shadow blur ${blur}px > 8px: ${describe(el)}`);
            }
          }
        }
      }

      // 6. Cut-off text CSS rules
      if (style.textOverflow === 'ellipsis') {
        violations.push(`${name} text-overflow: ellipsis on ${describe(el)}`);
      }
      const clamp = style.getPropertyValue('-webkit-line-clamp');
      if (clamp && clamp !== 'none' && clamp !== '0') {
        violations.push(`${name} -webkit-line-clamp: ${clamp} on ${describe(el)}`);
      }

      // 7. Cut-off text overflow check (scrollWidth > clientWidth with overflow-x hidden)
      if (
        style.overflowX === 'hidden'
        && el.clientWidth > 0
        && el.scrollWidth > el.clientWidth + 2
        && !el.closest('.ge-sheet-grid, .ge-deck-thumb-frame, .ge-deck-stage-frame')
        && !el.classList.contains('ge-sheet-editor')
        && !el.classList.contains('ge-sheet-spoken')
        && !el.classList.contains('ge-sheet-context-label')
        && !el.classList.contains('sr-only')
        && (el.textContent || '').trim().length > 0
      ) {
        // Only flag leaf or direct text-bearing elements to avoid flagging an outer overflow-hidden container
        const hasDirectText = Array.from(el.childNodes).some(n => n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim().length > 0);
        if (hasDirectText || /^(BUTTON|INPUT|SELECT|SPAN|A|LABEL|STRONG|H1|H2|H3|H4|P)$/.test(el.tagName)) {
          violations.push(`${name} horizontal text cut-off (scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}): ${describe(el)}`);
        }
      }
    }

    // 5. Forbidden internal IDs / code tool names / schema versions in visible text nodes
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || !isVisible(parent)) continue;
      const text = (node.textContent || '').trim();
      if (!text) continue;
      const hit = text.match(FORBIDDEN_TEXT_RE);
      if (hit) {
        violations.push(`${name} internal identifier "${hit[0]}" visible in ${describe(parent)}`);
      }
    }

    return { menuRowHeight, toolRowHeight, violations };
  }, { selector: rootSelector, name: label });
}

test('Report Studio style-guard: Sheet, Document, and Deck match Sheet chrome tokens and AI Assist obeys all visual rules', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Sheet editor + AI Assist open with a preview
  await page.goto('/dashboard/report-studio');
  await dismissToasts(page);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank sheet/i }).click();
  await expect(page.locator('.ge-sheet-editor')).toBeVisible({ timeout: 15_000 });
  const sheetIdle = await auditEditorRoot(page, '.ge-sheet-editor', 'Sheet(idle)');

  await page.getByRole('button', { name: 'AI Assist' }).click();
  await expect(page.getByTestId('studio-ai-drawer')).toBeVisible({ timeout: 10_000 });
  await previewStudioAi(page, 'sheet');
  await expect(page.getByTestId('ai-change-row').first()).toBeVisible({ timeout: 10_000 });
  const sheetAi = await auditEditorRoot(page, '.ge-sheet-editor', 'Sheet(AI)');

  // 2. Document editor + AI Assist open with a preview
  await page.goto('/dashboard/report-studio');
  await dismissToasts(page);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank document/i }).click();
  await expect(page.getByTestId('document-editor')).toBeVisible({ timeout: 15_000 });
  const docIdle = await auditEditorRoot(page, '[data-testid="document-editor"]', 'Document(idle)');

  await page.getByRole('button', { name: 'AI Assist' }).click();
  await expect(page.getByTestId('studio-ai-drawer')).toBeVisible({ timeout: 10_000 });
  await previewStudioAi(page, 'document');
  await expect(page.getByTestId('ai-change-row').first()).toBeVisible({ timeout: 10_000 });
  const docAi = await auditEditorRoot(page, '[data-testid="document-editor"]', 'Document(AI)');

  // 3. Deck editor + AI Assist open with a preview
  await page.goto('/dashboard/report-studio');
  await dismissToasts(page);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: /Blank deck/i }).click();
  await expect(page.getByTestId('deck-editor')).toBeVisible({ timeout: 15_000 });
  const deckIdle = await auditEditorRoot(page, '[data-testid="deck-editor"]', 'Deck(idle)');

  await page.getByRole('button', { name: 'AI Assist' }).click();
  await expect(page.getByTestId('studio-ai-drawer')).toBeVisible({ timeout: 10_000 });
  await previewStudioAi(page, 'deck');
  await expect(page.getByTestId('ai-change-row').first()).toBeVisible({ timeout: 10_000 });
  const deckAi = await auditEditorRoot(page, '[data-testid="deck-editor"]', 'Deck(AI)');

  const allViolations = [
    ...sheetIdle.violations,
    ...sheetAi.violations,
    ...docIdle.violations,
    ...docAi.violations,
    ...deckIdle.violations,
    ...deckAi.violations,
  ];

  // Cross-editor chrome height parity (<= 1px tolerance across Sheet, Document, Deck)
  const menuHeights = [sheetIdle.menuRowHeight, docIdle.menuRowHeight, deckIdle.menuRowHeight];
  const toolHeights = [sheetIdle.toolRowHeight, docIdle.toolRowHeight, deckIdle.toolRowHeight];
  if (Math.max(...menuHeights) - Math.min(...menuHeights) > 1.1) {
    allViolations.push(`Menu row heights differ by > 1px: Sheet=${sheetIdle.menuRowHeight}px, Doc=${docIdle.menuRowHeight}px, Deck=${deckIdle.menuRowHeight}px`);
  }
  if (Math.max(...toolHeights) - Math.min(...toolHeights) > 1.1) {
    allViolations.push(`Tool row heights differ by > 1px: Sheet=${sheetIdle.toolRowHeight}px, Doc=${docIdle.toolRowHeight}px, Deck=${deckIdle.toolRowHeight}px`);
  }

  expect(allViolations, `Style-guard violations:\n${allViolations.map(v => ` - ${v}`).join('\n')}`).toEqual([]);
});
