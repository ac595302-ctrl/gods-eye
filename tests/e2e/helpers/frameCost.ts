import type { Page } from '@playwright/test';

/** What a page does in a window of time: frames asked for, draw calls, timers that fire, long tasks, and the browser's own
 * totals for script, style and layout. The counters add one call each; nothing polls while a window is measured. */
export async function countFrameCost(page: Page) {
  await page.addInitScript(() => {
    const cost = (window as any).frameCost = { frames: 0, draws: 0, timers: 0, long: 0, longMs: 0, from: {} as Record<string, number> };
    const place = () => (new Error().stack || '').split('\n').slice(2).map((line) => line.match(/([^/\s(]+\.(?:tsx?|js))[^:]*:(\d+)/)).filter(Boolean).slice(0, 2).map((found) => found![1] + ':' + found![2]).join(' < ');
    const note = (kind: string) => { if ((window as any).frameCostNames) { const key = kind + ' ' + place(); cost.from[key] = (cost.from[key] || 0) + 1; } };
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) => { note('frame'); return raf((now) => { cost.frames += 1; run(now); }); };
    for (const name of ['setTimeout', 'setInterval'] as const) {
      const own = window[name].bind(window) as (...input: unknown[]) => number;
      (window as any)[name] = (run: unknown, wait?: number, ...rest: unknown[]) => { note(name + '(' + (wait || 0) + ')'); return own(typeof run === 'function' ? (...input: unknown[]) => { cost.timers += 1; (run as (...input: unknown[]) => void)(...input); } : run, wait, ...rest); };
    }
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype] as any[]) for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
      const own = prototype[name]; if (typeof own === 'function') prototype[name] = function (...input: unknown[]) { cost.draws += 1; return own.apply(this, input); };
    }
    try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) { cost.long += 1; cost.longMs += entry.duration; } }).observe({ entryTypes: ['longtask'] }); } catch { /* counted as none */ }
  });
}
export async function frameCost(page: Page, during: () => Promise<unknown>, names = false) {
  const session = await page.context().newCDPSession(page); await session.send('Performance.enable');
  const read = async () => { const { metrics } = await session.send('Performance.getMetrics'); return Object.fromEntries(metrics.map(({ name, value }) => [name, value])); };
  await page.evaluate((names) => { const cost = (window as any).frameCost; Object.assign(cost, { frames: 0, draws: 0, timers: 0, long: 0, longMs: 0, from: {} }); (window as any).frameCostNames = names; }, names);
  const before = await read(), started = Date.now(); await during(); const after = await read(), seconds = (Date.now() - started) / 1000;
  const counted = await page.evaluate(() => { (window as any).frameCostNames = false; return structuredClone((window as any).frameCost); }); await session.detach();
  const ms = (name: string) => Math.round((after[name] - before[name]) * 10000) / 10;
  return { seconds: Math.round(seconds * 10) / 10, frames: counted.frames, draws: counted.draws, timers: counted.timers, longTasks: counted.long, longMs: Math.round(counted.longMs),
    taskMs: ms('TaskDuration'), scriptMs: ms('ScriptDuration'), styleMs: ms('RecalcStyleDuration'), layoutMs: ms('LayoutDuration'), styles: after.RecalcStyleCount - before.RecalcStyleCount, layouts: after.LayoutCount - before.LayoutCount,
    from: Object.entries(counted.from as Record<string, number>).sort((a, b) => b[1] - a[1]).slice(0, 14) };
}
