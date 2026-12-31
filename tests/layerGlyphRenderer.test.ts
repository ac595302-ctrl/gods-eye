import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLayerGlyphScene } from '../src/features/world-map/ui/components/layerGlyphRenderer';
import type { MapOverlay, OverlayPass } from '../src/features/world-map/ui/components/mapOverlay';
import type { LayerGlyphRow } from '../src/features/world-map/runtime/layerGlyphs';

// Use the real scene and buffer attributes, with an in-memory image and overlay. Images load
// in a controlled order so replacement rows and late completions exercise the actual owner.
const images: FakeImage[] = [];
let paints = 0, schedules = 0, removals = 0, pass: OverlayPass | undefined;
class FakeImage {
  onload: (() => void) | null = null;
  src = '';
  constructor() { images.push(this); }
}
class FakeSvg {
  cloneNode() { return new FakeSvg(); }
  setAttribute() {}
}
class FakeSerializer { serializeToString() { return '<svg/>'; } }
const originalDocument = globalThis.document, originalImage = globalThis.Image, originalSerializer = globalThis.XMLSerializer;
Object.assign(globalThis, {
  document: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => { paints++; } }) }) },
  Image: FakeImage,
  XMLSerializer: FakeSerializer,
});

try {
  const overlay = {
    add(value: OverlayPass) { pass = value; return () => { removals++; }; },
    schedule() { schedules++; },
  } as unknown as MapOverlay;
  const owner = createLayerGlyphScene(overlay);
  const row = (id: string, key: string): LayerGlyphRow => ({ id, key, lat: 0, lng: 0, altitude: 0, ground: true, color: '#fff' });
  const a = row('a', 'camera'), b = row('b', 'quake'), c = row('c', 'fire');
  const svg = () => new FakeSvg() as unknown as SVGSVGElement;
  const drawing = () => {
    let geometry: THREE.BufferGeometry | undefined;
    const renderer = {
      getPixelRatio: () => 1,
      render(scene: THREE.Scene) { geometry = (scene.children[0] as THREE.Points).geometry; },
    } as unknown as THREE.WebGLRenderer;
    assert.ok(pass);
    pass.draw({ renderer, width: 1000, height: 700, now: 0, view: { center: { lat: 0, lng: 0 }, range: 20_000_000, heading: 0, tilt: 0 } });
    assert.ok(geometry);
    return geometry;
  };
  const cells = (geometry: THREE.BufferGeometry) => Array.from((geometry.getAttribute('cell') as THREE.BufferAttribute).array);

  const initial = [a, b, { ...a, id: 'a2' }];
  owner.update(initial);
  const first = drawing();
  assert.deepEqual(cells(first), [-1, -1, -1, -1, -1, -1]);
  owner.update(initial);
  assert.equal(drawing(), first, 'an unchanged row list does not rebuild geometry');
  owner.symbols([{ key: 'camera', svg: svg() }, { key: 'quake', svg: svg() }]);
  assert.equal(images.length, 2);
  images[0].onload?.();
  assert.equal(drawing(), first, 'loading a symbol does not replace the geometry');
  assert.deepEqual(cells(first), [0, 0, -1, -1, 0, 0], 'all records using the loaded symbol appear');

  owner.update([b, a, { ...b, id: 'b2' }]);
  const second = drawing();
  assert.deepEqual(cells(second), [-1, -1, 0, 0, -1, -1]);
  owner.update([b, a]);
  const current = drawing();
  images[1].onload?.();
  assert.equal(drawing(), current);
  assert.deepEqual(cells(current), [1, 0, 0, 0], 'a late symbol applies to the current row order');
  assert.deepEqual(cells(second), [-1, -1, 0, 0, -1, -1], 'retired geometry is untouched');

  owner.update([a, c]);
  owner.symbols([{ key: 'fire', svg: svg() }]);
  owner.update([a]);
  const afterWithdrawal = drawing();
  images[2].onload?.();
  assert.equal(drawing(), afterWithdrawal);
  assert.deepEqual(cells(afterWithdrawal), [0, 0], 'a removed row does not return when its image arrives');

  owner.update([a, c]);
  owner.symbols([{ key: 'late', svg: svg() }]);
  let geometryDisposed = 0;
  drawing().addEventListener('dispose', () => { geometryDisposed++; });
  owner.dispose();
  const afterDispose = { paints, schedules };
  images[3].onload?.();
  assert.deepEqual({ paints, schedules }, afterDispose, 'a completion after disposal does nothing');
  assert.equal(geometryDisposed, 1);
  assert.equal(removals, 1);
  owner.dispose();
  assert.equal(removals, 1, 'disposal is idempotent');
} finally {
  Object.assign(globalThis, { document: originalDocument, Image: originalImage, XMLSerializer: originalSerializer });
}
console.log('layerGlyphRenderer: current symbols update without geometry rebuilds or stale completions');
