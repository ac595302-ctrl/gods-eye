import { expect, test } from '@playwright/test';

// A view appears when its code arrives: React.lazy held it back until 300 ms after its placeholder (1 Dec 2026).
test('a lazily loaded view shows at once, a slow one shows its placeholder first, a failed one reaches its boundary', async ({ page }) => {
  await page.goto('/dashboard/notepad');
  const seen = await page.evaluate(async () => {
    const at = (url: string) => import(/* @vite-ignore */ url);
    // The app's own copies of React, so that hooks and the root belong together.
    const used = async (file: string, name: string) => { const url = new RegExp(`from "([^"]*/${name}\\.js[^"]*)"`).exec(await (await fetch(file)).text())![1], module = await at(url); return module.default || module; };
    const [{ lazy }, React, { createRoot: root }] = await Promise.all([at('/src/platform/lazyView.ts'), used('/src/platform/lazyView.ts', 'react'), used('/src/main.tsx', 'react-dom_client')]);
    const { createElement: h, Suspense, Component } = React;
    class Boundary extends Component { state = { failed: false }; static getDerivedStateFromError() { return { failed: true }; } render() { return (this as any).state.failed ? h('i', { className: 'failed' }) : (this as any).props.children; } }
    const run = (load: () => Promise<unknown>) => new Promise<Record<string, number>>(resolve => {
      const host = document.body.appendChild(document.createElement('div')), from = performance.now(), times: Record<string, number> = {};
      let mounts = 0;
      const View = lazy(async () => { await load(); return { default: () => { React.useEffect(() => { mounts++; }, []); return h('b', { className: 'view' }); } }; });
      const tree = root(host); tree.render(h(Boundary, null, h(Suspense, { fallback: h('em', { className: 'placeholder' }) }, h(View))));
      const look = () => {
        for (const name of ['view', 'placeholder', 'failed']) if (!(name in times) && host.querySelector(`.${name}`)) times[name] = performance.now() - from;
        if (performance.now() - from < 900) requestAnimationFrame(look); else { times.mounts = mounts; times.placeholderLeft = host.querySelectorAll('.placeholder').length; tree.unmount(); host.remove(); resolve(times); }
      };
      look();
    });
    const wait = (ms: number) => () => new Promise(resolve => setTimeout(resolve, ms));
    const quick = await run(wait(40)), slow = await run(wait(420)), failed = await run(async () => { throw Error('gone'); });
    let code = 0;
    const ahead = lazy(async () => { code++; return { default: () => h('b', { className: 'view' }) }; });
    await ahead.preload(); await ahead.preload();
    const host = document.body.appendChild(document.createElement('div')), tree = root(host);
    tree.render(h(ahead)); await new Promise(resolve => setTimeout(resolve, 60));
    const preloaded = host.querySelectorAll('.view').length; tree.unmount(); host.remove();
    return { quick, slow, failed, preloaded, code };
  });
  expect(seen.quick.view).toBeLessThan(140);
  expect(seen.quick.placeholder).toBeUndefined();
  expect(seen.quick.mounts).toBe(1);
  expect(seen.slow.placeholder).toBeGreaterThan(150);
  expect(seen.slow.placeholder).toBeLessThan(400);
  expect(seen.slow.view).toBeLessThan(560);
  expect(seen.slow.mounts).toBe(1);
  expect(seen.slow.placeholderLeft).toBe(0);
  expect(seen.failed.failed).toBeLessThan(200);
  expect(seen.failed.view).toBeUndefined();
  expect(seen.preloaded).toBe(1);
  expect(seen.code).toBe(1);
});
