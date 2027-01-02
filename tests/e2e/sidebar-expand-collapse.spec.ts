import { test, expect, type Locator, type Page } from '@playwright/test';

// Owner, 6 Dec 2026: "make sure the sidebar moves/button/expands/collapses at the same EXACT time in every scenario or app
// feature (fast, yet controlled with a nice animation THAT IS PERF FREE)". The page lays out once at the click; every part
// of the motion runs one 320 ms clock (src/components/layout/sidebarMotion.ts). These checks keep it that way.

const isolate = (page: Page) => page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'Isolated sidebar motion qualification; no account/provider read' } }));

/** Every script-made animation (the sidebar motion's), with its target, clock and animated properties. Presses the button
 * and reads the motion that it starts. The parts are taken from the press itself: on a page that draws
 * slowly two frames can last longer than the 320 ms, and a finished part is no longer on the document's list. */
const motionClocks = (button: Locator) => button.evaluate(async node => {
  (node as HTMLElement).click();
  let motion: Animation[] = [];
  for (let frame = 0; frame < 20 && !motion.length; frame += 1) {
    motion = document.getAnimations().filter(animation => animation.constructor === Animation && !(animation.effect as KeyframeEffect).target?.closest('[data-drawing-rehearsal]'));
    if (!motion.length) await new Promise(requestAnimationFrame);
  }
  await Promise.all(motion.map(animation => animation.ready.catch(() => undefined)));
  return motion.map(animation => {
    const effect = animation.effect as KeyframeEffect, target = effect.target as HTMLElement;
    const name = target.dataset.sidebarGlass !== undefined ? 'glass' : target.dataset.sidebarFollower !== undefined ? 'page' : String(target.className).split(' ')[0];
    return { target: name, duration: effect.getTiming().duration, start: animation.startTime,
      properties: Object.keys(effect.getKeyframes()[0]).filter(key => !['offset', 'easing', 'composite', 'computedOffset'].includes(key)) };
  });
});

for (const route of ['/dashboard/global-feed', '/dashboard/neural-map', '/dashboard/world-map']) {
  test(`one clock and one page layout when the sidebar collapses and expands: ${route}`, async ({ page }) => {
    await isolate(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(route);
    await page.waitForTimeout(1500);
    const rowTops = () => page.locator('.sidebar-nav-row').evaluateAll(items => items.map(item => Math.round(item.getBoundingClientRect().top)));
    const before = await rowTops();

    for (const [name, rest] of [['Collapse Sidebar', '76px'], ['Expand Sidebar', '216px']] as const) {
      // The page's laid-out width (offsetWidth ignores the slide), on every frame of the motion.
      await page.evaluate(() => {
        const follower = document.querySelector<HTMLElement>('[data-sidebar-follower]')!;
        // The width before the press is the first: on a slow page the next frame may already show the new one.
        const widths: number[] = [follower.offsetWidth];
        (window as unknown as { __widths: number[] }).__widths = widths;
        const sample = () => { widths.push(follower.offsetWidth); if (widths.length < 40) requestAnimationFrame(sample); };
        requestAnimationFrame(sample);
      });
      const clocks = await motionClocks(page.getByRole('button', { name, exact: true }));
      // The glass and its cutting box, its edge and shade, the page, the selected row's highlight, the footer's ground and
      // the names: all present, all 320 ms, all started together.
      expect(clocks.map(clock => clock.target)).toEqual(expect.arrayContaining(['sidebar-cut', 'glass', 'sidebar-shade-cut', 'sidebar-shade', 'sidebar-edge', 'page', 'sidebar-row-cut', 'sidebar-row-fill', 'sidebar-row-cap', 'sidebar-foot-ground', 'sidebar-nav-name']));
      expect(new Set(clocks.map(clock => clock.duration))).toEqual(new Set([320]));
      expect(new Set(clocks.map(clock => clock.start)).size, clocks.map(clock => `${clock.target} ${clock.start}`).join(', ')).toBe(1);
      // Every part moves on the compositor (owner, 11 Dec 2026: a clip-path animation left the open glass behind the edge
      // while the page was busy).
      for (const clock of clocks) for (const property of clock.properties) expect(['transform', 'opacity'], `${clock.target} animates ${property}`).toContain(property);
      await expect(page.locator('aside.sidebar-glass')).toHaveCSS('width', rest);
      await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
      // The page took its new width once, in the frame of the click, and kept it (no width in between).
      const widths = await page.evaluate(() => (window as unknown as { __widths: number[] }).__widths);
      expect(widths.filter((width, index) => index > 0 && width !== widths[index - 1]).length, `page widths, frame by frame: ${widths.join(',')}`).toBe(1);
      expect(await page.locator('[data-sidebar-follower]').evaluate(element => element.getAnimations().length)).toBe(0);
    }
    // No row moved: the rows are as tall in the closed rail as in the open panel.
    expect(await rowTops()).toEqual(before);
  });
}

test('the eight footer buttons glide between two rows and one column, and a second press while moving completes the first', async ({ page }) => {
  await isolate(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/neural-map');
  const places = () => page.locator('[data-sidebar-foot-item]').evaluateAll(items => items.map(item => { const box = item.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.top)]; }));
  await expect(page.locator('[data-sidebar-foot-item]')).toHaveCount(8);
  const open = await places();
  expect(new Set(open.map(([, top]) => top)).size).toBe(2);
  expect(new Set(open.map(([left]) => left)).size).toBe(4);
  expect(await page.locator('[data-sidebar-foot-item]').evaluateAll(items => items.every((item, index) => {
    const a = item.getBoundingClientRect();
    return a.width >= 38 && a.height >= 38 && items.slice(index + 1).every(other => {
      const b = other.getBoundingClientRect();
      return a.right <= b.left || a.bottom <= b.top || b.right <= a.left || b.bottom <= a.top;
    });
  }))).toBe(true);
  await page.getByRole('button', { name: 'Collapse Sidebar', exact: true }).click();
  // Pressed again at once: the first motion completes and the sidebar opens again.
  await page.getByRole('button', { name: 'Expand Sidebar', exact: true }).click();
  await expect(page.locator('aside.sidebar-glass')).toHaveCSS('width', '216px');
  await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
  expect(await places()).toEqual(open);
  await page.getByRole('button', { name: 'Collapse Sidebar', exact: true }).click();
  await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
  // One column at the middle of the rail.
  const closed = await places();
  expect(new Set(closed.map(([left]) => left)).size).toBe(1);
  await expect(page.locator('html')).not.toHaveAttribute('data-sidebar-motion');
});

// Owner, 9 Dec 2026: "the sidebar animation causes the sidebar to ghost and flicker after it closes and opens". The motion
// ended by cancelling its animations a task before the sidebar left its moving form, so a frame could show the open-width
// glass unclipped and the edge piece at its start. Every frame must show either a playing (or held) motion or the rest form.
test('no frame shows the moving form without its motion when the sidebar collapses and expands', async ({ page }) => {
  await isolate(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/global-feed');
  await page.waitForTimeout(1000);
  for (const name of ['Collapse Sidebar', 'Expand Sidebar', 'Collapse Sidebar', 'Expand Sidebar']) {
    await page.evaluate(() => {
      const bare: string[] = [];
      (window as unknown as { __bare: string[] }).__bare = bare;
      let frames = 0;
      const sample = () => {
        const glass = document.querySelector<HTMLElement>('aside[data-sidebar-glass]');
        const moving = glass?.dataset.moving !== undefined;
        const parts = [...(moving ? ['[data-sidebar-cut]'] : []), '[data-sidebar-edge]', '[data-sidebar-shade-cut]', '[data-sidebar-shade]', '[data-sidebar-row-cut]', '[data-sidebar-row-fill]', '[data-sidebar-row-cap]', '[data-sidebar-foot-ground]'];
        if (moving && !document.querySelector('[data-sidebar-row-cut]')) bare.push(`no selected-row highlight at frame ${frames}`);
        for (const [part, element] of [['glass', moving ? glass : null], ...parts.map(selector => [selector, document.querySelector<HTMLElement>(selector)] as const)] as const) {
          if (element && element.getAnimations().length === 0) bare.push(`${part} at frame ${frames}`);
        }
        if (++frames < 45) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      const props: string[] = [];
      (window as unknown as { __props: string[] }).__props = props;
      new MutationObserver((_, observer) => {
        if (!document.querySelector('aside[data-sidebar-glass][data-moving]')) return;
        observer.disconnect();
        for (const animation of document.getAnimations().filter(animation => animation.constructor === Animation)) {
          const effect = animation.effect as KeyframeEffect | null;
          if (!effect?.target?.closest?.('.sidebar-shell, [data-sidebar-follower]')) continue;
          for (const frame of effect.getKeyframes()) for (const key of Object.keys(frame)) {
            if (!['transform', 'opacity', 'offset', 'computedOffset', 'easing', 'composite'].includes(key) && !props.includes(key)) props.push(key);
          }
        }
      }).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-moving'] });
    });
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __bare: string[] }).__bare), `${name}: moving parts drawn with no motion`).toEqual([]);
    // Owner, 11 Dec 2026: "a textured expanded sidebar stays in place after the main one is closed and then shoots back".
    // A clip-path or width animation runs on the page's main thread and falls behind the edge when the page is busy; every
    // part of the motion moves by transform or opacity only, which the compositor draws on time.
    expect(await page.evaluate(() => (window as unknown as { __props: string[] }).__props), `${name}: properties the motion animates`).toEqual([]);
  }
});

test('with reduced motion the sidebar changes at once', async ({ page }) => {
  await isolate(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/neural-map');
  await page.getByRole('button', { name: 'Collapse Sidebar', exact: true }).click();
  await expect(page.locator('aside.sidebar-glass')).toHaveCSS('width', '76px');
  expect(await page.evaluate(() => document.getAnimations().filter(animation => animation.constructor === Animation).length)).toBe(0);
});

// Global Feed folds the section names that have no room into a menu, in the frame of the new width (FeedSections.tsx).
test('the section names fold and come back with the sidebar: no resize loop, and no frame with a cut name', async ({ page }) => {
  await isolate(page);
  const said: string[] = [];
  page.on('console', message => { if (/ResizeObserver|flushSync/.test(message.text())) said.push(message.text()); });
  await page.addInitScript(() => {
    const loops: string[] = []; (window as unknown as { __loops: string[] }).__loops = loops;
    window.addEventListener('error', event => { if (/ResizeObserver/.test(event.message)) loops.push(event.message); });
  });
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto('/dashboard/global-feed');
  const sections = page.getByRole('navigation', { name: 'Global Feed sections' }), more = sections.getByRole('button', { name: 'More sections' });
  await expect(more).toBeVisible();
  const folded = await sections.locator(':scope > button').count();
  for (const name of ['Collapse Sidebar', 'Expand Sidebar', 'Collapse Sidebar', 'Expand Sidebar']) {
    await page.evaluate(() => {
      const cut: string[] = []; (window as unknown as { __cut: string[] }).__cut = cut; (window as unknown as { __read: number }).__read = 0;
      let frames = 0;
      const nav = document.querySelector<HTMLElement>('.global-primary-nav')!;
      const look = (frame: number) => {
        const end = nav.getBoundingClientRect().right;
        for (const tab of nav.querySelectorAll<HTMLElement>(':scope > button, :scope > div > button')) if (tab.getBoundingClientRect().right > end + 1) cut.push(`${tab.textContent || tab.getAttribute('aria-label')} at frame ${frame}`);
      };
      // Each frame is read as it is painted. The row folds its names in the frame's resize step, which comes after the
      // animation callbacks and before the paint; an observer made in the callback is told last in that same step.
      const sample = () => {
        const frame = frames, painted = new ResizeObserver(() => { painted.disconnect(); look(frame); });
        painted.observe(nav);
        if (++frames < 45) requestAnimationFrame(sample); else (window as unknown as { __read: number }).__read = frames;
      };
      requestAnimationFrame(sample);
    });
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
    // The wider page shows more names, the narrower one the same as before.
    if (name === 'Collapse Sidebar') await expect.poll(() => sections.locator(':scope > button').count()).toBeGreaterThan(folded);
    else await expect.poll(() => sections.locator(':scope > button').count()).toBe(folded);
    await page.waitForTimeout(400);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __read?: number }).__read)).toBe(45);
    expect(await page.evaluate(() => (window as unknown as { __cut: string[] }).__cut), `${name}: names past the end of the row`).toEqual([]);
  }
  expect(await page.evaluate(() => (window as unknown as { __loops: string[] }).__loops)).toEqual([]);
  expect(said).toEqual([]);
});

test('the unread total stays clear of the bell and the next action at either sidebar width', async ({page}) => {
  await isolate(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:1440,height:900});
  await page.goto('/dashboard/neural-map');
  const toggle=page.getByTestId('sidebar-notifications');
  for (const rail of [false,true]) {
    if (rail) await page.getByRole('button',{name:'Collapse Sidebar',exact:true}).click();
    await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
    for (const total of [1,12,108,0]) {
      await page.evaluate(async count=>{
        const {useNotificationStore}=await import(/* @vite-ignore */ '/src/store/useNotificationStore.ts' as string);
        useNotificationStore.setState({history:Array.from({length:count},(_,i)=>({
          id:'notice-'+i,featureId:'system',level:'info',title:'Notice '+i,createdAt:Date.now()
        }))});
      },total);
      await expect(toggle).toHaveAccessibleName(total ? 'Notifications, '+total+' unread' : 'Notifications');
      if (!total) { await expect(toggle.locator('.sidebar-unread')).toHaveCount(0); continue; }
      await expect(toggle.locator('.sidebar-unread')).toHaveText(total>99?'99+':String(total));
      const problem=await toggle.evaluate((button,compact)=>{
        const contains=(a:DOMRect,b:DOMRect)=>a.left<=b.left && a.right>=b.right && a.top<=b.top && a.bottom>=b.bottom;
        const box=button.getBoundingClientRect();
        const badge=button.querySelector('.sidebar-unread')!.getBoundingClientRect();
        const icon=button.querySelector('svg')!.getBoundingClientRect();
        const footer=button.closest('[data-sidebar-foot-body]')!;
        if (!contains(footer.getBoundingClientRect(),badge)) return 'count clipped';
        if (Math.abs(box.x + box.width / 2 - icon.x - icon.width / 2) > 0.75 ||
            Math.abs(box.y + box.height / 2 - icon.y - icon.height / 2) > 0.75) return 'bell moved off center';
        if (icon.width > (compact ? 20.5 : 16.5) || icon.height > (compact ? 20.5 : 16.5)) return 'oversized footer glyph';
        if (badge.bottom > icon.top && badge.left < icon.right) return 'count overlaps the bell';
        if (!compact && (badge.right > box.right || badge.left < box.left)) return 'count spills into the gap';
        for(const sibling of footer.querySelectorAll('[data-sidebar-foot-item]')){
          if (sibling===button) continue;
          const r=sibling.getBoundingClientRect();
          if (badge.left<r.right && badge.right>r.left && badge.top<r.bottom && badge.bottom>r.top) return 'count covers another action';
        }
        return null;
      },rail);
      expect(problem).toBeNull();
      if(process.env.WORLD_SHOTS && (total===1 || total===108))
        await page.locator('[data-sidebar-foot-body]').screenshot({path:process.env.WORLD_SHOTS+'/foot-'+rail+'-'+total+'.png'});
    }
  }
});

test('compact sidebar expands over the page and preserves the desktop choice on resize', async ({ page }) => {
  await isolate(page);
  await page.setViewportSize({ width: 1200, height: 755 });
  await page.goto('/dashboard/notepad');
  const trigger = page.getByTestId('sidebar-toggle');
  const rail = page.locator('aside.sidebar-glass');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.setViewportSize({ width: 700, height: 646 });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(rail.locator('.sidebar-logo')).toHaveCSS('opacity', '1');
  await expect(rail.locator('.sidebar-head>span')).toHaveCSS('opacity', '0');
  const width = await page.locator('.sidebar-shell').evaluate(node => node.clientWidth);
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(rail).not.toHaveAttribute('data-moving');
  await expect(rail.locator('.sidebar-head>span')).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('sidebar-nav-world-map').locator('.sidebar-nav-name')).toBeVisible();
  expect(await page.locator('.sidebar-shell').evaluate(node => node.clientWidth)).toBe(width);
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded','false');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(rail).not.toHaveAttribute('data-moving');
  await page.mouse.click(680,20);
  await expect(trigger).toHaveAttribute('aria-expanded','false');
  await page.setViewportSize({ width: 1200, height: 755 });
  await expect(trigger).toHaveAttribute('aria-expanded','true');
});

test('folded rail keeps destination and utility icons equally readable', async ({page}, info) => {
  await isolate(page);
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button',{name:'Collapse Sidebar',exact:true}).click();
  const rail = page.locator('.sidebar-panel[data-folded]');
  await expect(rail).toBeVisible();
  await expect(page.locator('aside.sidebar-glass')).not.toHaveAttribute('data-moving');
  for (const height of [1000, 905, 800, 720]) {
    await page.setViewportSize({width:1440, height});
    const icons = await rail.locator('.sidebar-nav-icon, .sidebar-action-button svg:not([data-shown=false])').evaluateAll(nodes =>
      nodes.map(node => [node.clientWidth,node.clientHeight,getComputedStyle(node).opacity]));
    expect(icons.length).toBeGreaterThanOrEqual(23);
    expect(icons.every(([w,h,a])=> w===20 && h===20 && a==='1')).toBe(true);
    expect(await rail.locator('.sidebar-navigation').evaluate(n=>n.scrollHeight-n.clientHeight)).toBeLessThanOrEqual(1);
    await rail.screenshot({path:info.outputPath('rail-'+height+'.png')});
  }
});
