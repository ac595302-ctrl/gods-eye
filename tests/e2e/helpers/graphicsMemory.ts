import type { CDPSession, Page } from '@playwright/test';

/** What the page's drawings hold on the graphics card, counted from the calls they make: textures, shapes and targets by
 * their sizes, and each canvas's own picture with its antialiasing samples and depth. The browser does not tell a page
 * this. Install before the page opens. */
export async function countGraphics(page: Page) {
  await page.addInitScript(() => {
    type Held = { textures: Map<object, number>; shapes: Map<object, number>; targets: Map<object, number>; unit: number; bound: Map<string, object | null> };
    const drawings: Array<{ gl: WeakRef<WebGL2RenderingContext>; held: Held; samples: number }> = [], of = new WeakMap<object, Held>();
    const perPixel = (format: number) => ({ 0x8229: 1, 0x822b: 2, 0x81a5: 2, 0x822d: 2, 0x822e: 4, 0x822f: 4, 0x8230: 8, 0x881a: 8, 0x8814: 16, 0x8d62: 2, 0x1903: 1, 0x1909: 1, 0x1906: 1, 0x88f0: 4, 0x8cad: 8 } as Record<number, number>)[format] ?? 4;
    const open = HTMLCanvasElement.prototype.getContext as any;
    (HTMLCanvasElement.prototype as any).getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      const gl = open.call(this, kind, ...rest);
      if (gl && /webgl/.test(kind) && !of.has(gl)) { const held: Held = { textures: new Map(), shapes: new Map(), targets: new Map(), unit: 0, bound: new Map() }; of.set(gl, held); drawings.push({ gl: new WeakRef(gl), held, samples: gl.getContextAttributes()?.antialias ? gl.getParameter(gl.SAMPLES) || 0 : 0 }); }
      return gl;
    };
    for (const prototype of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype] as any[]) {
      const after = (name: string, use: (held: Held, input: any[]) => void) => { const own = prototype[name]; if (typeof own === 'function') prototype[name] = function (...input: any[]) { const out = own.apply(this, input); const held = of.get(this); if (held) use(held, input); return out; }; };
      const texture = (held: Held, target: number) => held.bound.get(`t${held.unit}:${target >= 0x8515 && target <= 0x851a ? 0x8513 : target}`);
      const grow = (map: Map<object, number>, key: object | null | undefined, bytes: number, add = false) => { if (key) map.set(key, (add ? map.get(key) || 0 : 0) + bytes); };
      after('activeTexture', (held, [unit]) => { held.unit = unit; });
      after('bindTexture', (held, [target, value]) => { held.bound.set(`t${held.unit}:${target}`, value); });
      after('bindBuffer', (held, [target, value]) => { held.bound.set(`b${target}`, value); });
      after('bindRenderbuffer', (held, [, value]) => { held.bound.set('r', value); });
      after('bufferData', (held, [target, data]) => grow(held.shapes, held.bound.get(`b${target}`), typeof data === 'number' ? data : data?.byteLength || 0));
      after('texImage2D', (held, input) => { const [target, level, format] = input, source = input[5]; const width = input.length > 6 ? input[3] : source?.videoWidth || source?.naturalWidth || source?.width || 0, height = input.length > 6 ? input[4] : source?.videoHeight || source?.naturalHeight || source?.height || 0; grow(held.textures, texture(held, target), width * height * perPixel(format), level > 0 || (target >= 0x8516 && target <= 0x851a)); });
      after('texStorage2D', (held, [target, levels, format, width, height]) => grow(held.textures, texture(held, target), width * height * perPixel(format) * (target === 0x8513 ? 6 : 1) * (levels > 1 ? 4 / 3 : 1)));
      after('texStorage3D', (held, [target, levels, format, width, height, depth]) => grow(held.textures, texture(held, target), width * height * depth * perPixel(format) * (levels > 1 ? 4 / 3 : 1)));
      after('texImage3D', (held, [target, , format, width, height, depth]) => grow(held.textures, texture(held, target), width * height * depth * perPixel(format)));
      after('compressedTexImage2D', (held, input) => grow(held.textures, texture(held, input[0]), input[6]?.byteLength || 0, input[1] > 0));
      after('renderbufferStorage', (held, [, format, width, height]) => grow(held.targets, held.bound.get('r'), width * height * perPixel(format)));
      after('renderbufferStorageMultisample', (held, [, samples, format, width, height]) => grow(held.targets, held.bound.get('r'), width * height * Math.max(1, samples) * perPixel(format)));
      after('deleteTexture', (held, [value]) => { held.textures.delete(value); });
      after('deleteBuffer', (held, [value]) => { held.shapes.delete(value); });
      after('deleteRenderbuffer', (held, [value]) => { held.targets.delete(value); });
    }
    (window as any).graphicsNow = () => drawings.flatMap(({ gl: weak, held, samples }) => {
      const gl = weak.deref(); if (!gl || gl.isContextLost()) return [];
      const canvas = gl.canvas as HTMLCanvasElement, pixels = canvas.width * canvas.height, sum = (map: Map<object, number>) => [...map.values()].reduce((a, b) => a + b, 0);
      return [{ name: canvas.dataset?.mapOverlay !== undefined ? 'World Map overlay' : canvas.closest?.('[data-neural-stage]') ? 'Neural Map' : canvas.className || 'another drawing', size: `${canvas.width} x ${canvas.height}`,
        // The picture shown and the one being drawn, then the antialiasing samples with their depth.
        picture: pixels * (samples ? 8 + samples * 8 : 12), targets: sum(held.targets), textures: sum(held.textures), shapes: sum(held.shapes) }];
    });
  });
}
export interface Holding { heapMB: number; graphicsMB: number; nodes: number; drawings: Array<{ name: string; size: string; pictureMB: number; targetsMB: number; texturesMB: number; shapesMB: number }> }
/** The page's live data (objects and their buffers) after a full collection, and its drawings. */
export async function readHolding(page: Page, session: CDPSession): Promise<Holding> {
  for (let turn = 0; turn < 3; turn += 1) { await session.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(250); }
  const heap = await session.send('Runtime.getHeapUsage') as { usedSize: number; backingStorageSize?: number }, counts = await session.send('Memory.getDOMCounters').catch(() => ({ nodes: 0 }));
  const drawings = await page.evaluate(() => (window as any).graphicsNow()) as Array<{ name: string; size: string; picture: number; targets: number; textures: number; shapes: number }>, MB = (bytes: number) => Math.round(bytes / 2 ** 20 * 10) / 10;
  return { heapMB: MB(heap.usedSize + (heap.backingStorageSize || 0)), nodes: counts.nodes, graphicsMB: MB(drawings.reduce((sum, item) => sum + item.picture + item.targets + item.textures + item.shapes, 0)),
    drawings: drawings.map(item => ({ name: item.name, size: item.size, pictureMB: MB(item.picture), targetsMB: MB(item.targets), texturesMB: MB(item.textures), shapesMB: MB(item.shapes) })) };
}
