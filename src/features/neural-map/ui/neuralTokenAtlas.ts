import * as THREE from 'three';
import type { MemoryRecordType } from '../../../shared/memoryRecordPresentation';
import { TOKEN_SIGNS } from './tokenSigns';

/** The pictures on the map's tokens (owner, 12 Dec 2026: "give each node a pfp (cropped and aligned properly) to show
 * the entity/event"). A token shows its record's own picture cut to a circle around its subject (faces when the system
 * finds them), or its type's sign when it has none. A picture comes only from the record: its own media, or the Commons
 * file its Wikidata item names (neuralNodePictures.ts). The map never guesses an image from a name and never makes one.
 *
 * All tokens read one texture: 256 cells of 96 pixels. The first cells hold the type signs; the rest hold pictures, at
 * most 244 at a time. A record whose picture has no free cell keeps its sign. Nothing is kept on disk here: the server
 * keeps the files; this texture is rebuilt from them. */
export const ATLAS = { size: 1536, cell: 96, pad: 4 } as const;
export const ATLAS_ROW = ATLAS.size / ATLAS.cell;
export const ATLAS_CELLS = ATLAS_ROW * ATLAS_ROW;
const TYPES = Object.keys(TOKEN_SIGNS) as MemoryRecordType[];
/** The cell of a type's sign. */
export const signCell = (type: MemoryRecordType) => Math.max(0, TYPES.indexOf(type));
/** Cells below this hold signs; from it on, pictures. */
export const FIRST_PICTURE_CELL = TYPES.length;
/** At most this many pictures load at once. */
const LOADING = 4;
/** A finished picture reaches the texture with others that finish in the same short time (one upload, not one each). */
const UPLOAD_DELAY_MS = 120;
/** A picture that could not be read now (offline, a busy source) is asked again after this long; "no picture" is final. */
const RETRY_MS = 120_000;

export type Box = { x: number; y: number; width: number; height: number };
/** `photo`: cut to fill the circle. `logo`: whole, on a light disc, never cut. */
export type PictureKind = 'photo' | 'logo';
/** Where a record's picture is. `resolve`: a same-origin JSON answer names the file (`src`); otherwise `url` is the file. */
export type PictureSource = { key: string; url: string; kind: PictureKind; portrait?: boolean; resolve?: boolean };

/** The square to cut from a picture of `width` × `height`, so its subject is centred and not cut.
 * - Faces found: around the faces (the largest, and others at least half its size), the face a little above the middle
 *   and the head and shoulders inside, as a portrait is framed.
 * - No faces, a portrait of a person (`portrait`) taller than wide: the full width from near the top, where the head is.
 * - Otherwise the middle of the picture. */
/** The smallest square cut around a face, in the picture's pixels. */
const SMALLEST_CROP = 44;
export function pictureCrop(width: number, height: number, faces: readonly Box[] = [], portrait = false): Box {
  const short = Math.min(width, height), fit = (x: number, y: number, side: number): Box => {
    const s = Math.max(1, Math.min(short, side));
    return { x: Math.round(Math.min(Math.max(0, x), width - s)), y: Math.round(Math.min(Math.max(0, y), height - s)), width: Math.round(s), height: Math.round(s) };
  };
  const usable = faces.filter(face => face.width > 2 && face.height > 2 && face.x + face.width > 0 && face.y + face.height > 0 && face.x < width && face.y < height);
  if (usable.length) {
    const largest = usable.reduce((a, b) => b.width * b.height > a.width * a.height ? b : a);
    const kept = usable.filter(face => face.width >= largest.width * .5);
    const left = Math.min(...kept.map(face => face.x)), right = Math.max(...kept.map(face => face.x + face.width));
    const top = Math.min(...kept.map(face => face.y)), bottom = Math.max(...kept.map(face => face.y + face.height));
    const one = kept.length === 1, faceWidth = right - left, faceHeight = bottom - top;
    // One face: about 2.4 face widths shows the head with some room; a group: all the faces with a margin.
    const side = one ? Math.max(faceWidth * 2.4, faceHeight * 2.1) : Math.max(faceWidth * 1.35, faceHeight * 2.4);
    // A small face in a wide news photo is framed as a portrait too (a floor of a third of the photo left a face a quarter
    // of the token, 12 Dec 2026), enlarged at most about twice into its cell.
    const s = Math.min(short, Math.max(side, SMALLEST_CROP));
    return fit((left + right) / 2 - s / 2, (top + bottom) / 2 - s * .44, s);
  }
  if (portrait && height > width * 1.05) return fit(0, height * .04, width);
  return fit((width - short) / 2, (height - short) / 2, short);
}

type Detector = { detect(image: ImageBitmap): Promise<Array<{ boundingBox: DOMRectReadOnly }>> };
let detector: Detector | null | undefined;
/** The system's face finder, where the platform gives one (Electron turns on the Shape Detection API's FaceDetector; a browser without
 * it falls back to the plain crop). */
function faceDetector(): Detector | null {
  if (detector !== undefined) return detector;
  const Constructor = (globalThis as { FaceDetector?: new (options: { fastMode: boolean; maxDetectedFaces: number }) => Detector }).FaceDetector;
  try { detector = Constructor ? new Constructor({ fastMode: true, maxDetectedFaces: 8 }) : null; } catch { detector = null; }
  return detector;
}
async function findFaces(image: ImageBitmap): Promise<Box[]> {
  const finder = faceDetector();
  if (!finder) return [];
  try {
    const found = await Promise.race([finder.detect(image), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('slow')), 1500))]);
    return found.map(({ boundingBox: box }) => ({ x: box.x, y: box.y, width: box.width, height: box.height }));
  } catch { return []; }
}

/** The texture of signs and pictures, shared by every token of one map. */
/** Pictures known not to exist (the record has none, or its file is not a usable image), by source key. Such a node
 * shows its name inside it, like a record with no picture at all (NeuralFocusLabels.tsx). A failure that may pass
 * (busy, offline) is not recorded here: it is tried again. One list for every map in this window's script, bounded;
 * the listeners hear of new entries at most once per 150 ms. */
const missing = new Set<string>(), missingListeners = new Set<() => void>();
let missingVersion = 0, missingTimer: ReturnType<typeof setTimeout> | undefined;
export const MISSING_PICTURES_KEPT = 5000;
export const pictureMissing = (key: string) => missing.has(key);
export const missingPicturesVersion = () => missingVersion;
export function subscribeMissingPictures(listener: () => void) { missingListeners.add(listener); return () => { missingListeners.delete(listener); }; }
export function notePictureMissing(key: string) {
  if (missing.has(key)) return;
  missing.add(key);
  if (missing.size > MISSING_PICTURES_KEPT) missing.delete(missing.values().next().value as string);
  missingTimer ||= setTimeout(() => { missingTimer = undefined; missingVersion++; for (const listener of missingListeners) listener(); }, 150);
}

export class NeuralTokenAtlas {
  readonly texture: THREE.CanvasTexture;
  private canvas: OffscreenCanvas;
  private context: OffscreenCanvasRenderingContext2D;
  private cells = new Map<string, number>();
  private free: number[] = [];
  private wanted = new Map<string, PictureSource>();
  private loading = new Map<string, AbortController>();
  /** Pictures that cannot be shown: until when (Infinity: never, the record has none). */
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private unavailable = new Map<string, number>();
  private queue: PictureSource[] = [];
  private uploadTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  /** Called when a picture reaches the texture, so the map draws again. */
  onChange: () => void = () => undefined;
  constructor(private readonly fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.canvas = new OffscreenCanvas(ATLAS.size, ATLAS.size);
    this.context = this.canvas.getContext('2d', { alpha: true })!;
    for (let cell = ATLAS_CELLS - 1; cell >= FIRST_PICTURE_CELL; cell--) this.free.push(cell);
    TYPES.forEach((type, cell) => this.drawSign(cell, TOKEN_SIGNS[type]));
    this.texture = new THREE.CanvasTexture(this.canvas as unknown as HTMLCanvasElement);
    this.texture.flipY = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.anisotropy = 4;
  }
  private origin(cell: number) { return { x: (cell % ATLAS_ROW) * ATLAS.cell + ATLAS.pad, y: Math.floor(cell / ATLAS_ROW) * ATLAS.cell + ATLAS.pad, side: ATLAS.cell - ATLAS.pad * 2 }; }
  /** A type's sign: white strokes on a clear cell, at the stroke weight of the app's own icons. The shader reads the
   * alpha. */
  private drawSign(cell: number, path: string) {
    const { x, y, side } = this.origin(cell), c = this.context, scale = side * .46 / 24;
    c.save(); c.translate(x + side / 2 - 12 * scale, y + side / 2 - 12 * scale); c.scale(scale, scale);
    c.strokeStyle = '#fff'; c.lineWidth = 1.9; c.lineCap = 'round'; c.lineJoin = 'round';
    c.stroke(new Path2D(path)); c.restore();
  }
  /** The cell showing this picture, or undefined while it loads, while no cell is free and when it cannot be shown. */
  cell(source: PictureSource | null | undefined): number | undefined {
    if (!source || this.disposed) return undefined;
    const held = this.cells.get(source.key);
    if (held !== undefined) return held;
    if ((this.unavailable.get(source.key) ?? 0) > Date.now() || this.wanted.has(source.key)) return undefined;
    this.unavailable.delete(source.key);
    this.wanted.set(source.key, source); this.queue.push(source); this.pump();
    return undefined;
  }
  /** Keeps only the pictures of records the map still shows; their cells return to the free list. */
  retain(keys: ReadonlySet<string>) {
    for (const [key, cell] of [...this.cells]) if (!keys.has(key)) { this.cells.delete(key); this.free.push(cell); }
    for (const [key, controller] of [...this.loading]) if (!keys.has(key)) { controller.abort(); this.loading.delete(key); }
    for (const key of [...this.wanted.keys()]) if (!keys.has(key)) this.wanted.delete(key);
    this.queue = this.queue.filter(source => keys.has(source.key));
  }
  private pump() {
    while (!this.disposed && this.loading.size < LOADING && this.queue.length && this.free.length) {
      const source = this.queue.shift()!;
      if (!this.wanted.has(source.key) || this.cells.has(source.key)) continue;
      const controller = new AbortController();
      this.loading.set(source.key, controller);
      void this.load(source, controller.signal).then(image => {
        if (controller.signal.aborted || this.disposed) { if (image && image !== 'later') image.bitmap.close(); return; }
        if (!image || image === 'later') {
          this.unavailable.set(source.key, image === 'later' ? Date.now() + RETRY_MS : Infinity); this.wanted.delete(source.key);
          if (!image) notePictureMissing(source.key);
          // The map asks for cells only when its tokens are styled again: a later change marks them, once for many.
          if (image === 'later') this.retryTimer ||= setTimeout(() => { this.retryTimer = undefined; if (!this.disposed) this.onChange(); }, RETRY_MS + 50);
          return;
        }
        const cell = this.free.pop();
        if (cell === undefined) { image.bitmap.close(); this.wanted.delete(source.key); return; }
        this.draw(cell, image.bitmap, image.kind, image.faces, Boolean(source.portrait));
        image.bitmap.close();
        this.cells.set(source.key, cell); this.wanted.delete(source.key);
        this.scheduleUpload();
      }).finally(() => { if (this.loading.get(source.key) === controller) this.loading.delete(source.key); this.pump(); });
    }
  }
  private async load(source: PictureSource, signal: AbortSignal) {
    try {
      let url = source.url, kind = source.kind;
      if (source.resolve) {
        const answer = await this.fetcher(url, { signal, credentials: 'same-origin' });
        if (!answer.ok) return answer.status >= 500 || answer.status === 409 || answer.status === 429 ? 'later' : null;
        const body = await answer.json() as { state?: string; src?: unknown; kind?: unknown };
        if (body.state === 'failed' || body.state === 'not_checked') return 'later';
        if (body.state !== 'ready' || typeof body.src !== 'string' || !body.src.startsWith('/api/')) return null;
        url = body.src; if (body.kind === 'logo' || body.kind === 'photo') kind = body.kind;
      }
      const response = await this.fetcher(url, { signal, credentials: 'same-origin' });
      if (!response.ok) return response.status >= 500 || response.status === 429 ? 'later' : null;
      const blob = await response.blob();
      if (!/^image\//.test(blob.type) || blob.size > 8 * 1024 * 1024) return null;
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width < 24 || bitmap.height < 24) { bitmap.close(); return null; }
      return { bitmap, kind, faces: kind === 'photo' ? await findFaces(bitmap) : [] };
    } catch { return 'later' as const; }
  }
  private draw(cell: number, bitmap: ImageBitmap, kind: PictureKind, faces: Box[], portrait: boolean) {
    const { x, y, side } = this.origin(cell), c = this.context;
    // The cell's margin is drawn too (the picture's edge, stretched), so the texture's smaller copies do not darken the
    // circle's rim with the neighbouring cell.
    c.clearRect(x - ATLAS.pad, y - ATLAS.pad, ATLAS.cell, ATLAS.cell);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    if (kind === 'logo') {
      c.fillStyle = '#cfd9e2'; c.fillRect(x - ATLAS.pad, y - ATLAS.pad, ATLAS.cell, ATLAS.cell);
      // A logo is whole inside the circle: its box fits the square inscribed in the circle (0.71 of the side).
      const room = side * .68, scale = Math.min(room / bitmap.width, room / bitmap.height), w = bitmap.width * scale, h = bitmap.height * scale;
      c.drawImage(bitmap, x + (side - w) / 2, y + (side - h) / 2, w, h);
      return;
    }
    const crop = pictureCrop(bitmap.width, bitmap.height, faces, portrait), grow = ATLAS.pad * crop.width / side;
    const sx = Math.max(0, crop.x - grow), sy = Math.max(0, crop.y - grow), sw = Math.min(bitmap.width - sx, crop.width + grow * 2), sh = Math.min(bitmap.height - sy, crop.height + grow * 2);
    c.drawImage(bitmap, sx, sy, sw, sh, x - ATLAS.pad + (sx - (crop.x - grow)) * side / crop.width, y - ATLAS.pad + (sy - (crop.y - grow)) * side / crop.width, sw * side / crop.width, sh * side / crop.width);
  }
  private scheduleUpload() {
    if (this.uploadTimer) return;
    this.uploadTimer = setTimeout(() => { this.uploadTimer = undefined; if (this.disposed) return; this.texture.needsUpdate = true; this.onChange(); }, UPLOAD_DELAY_MS);
  }
  /** For measurement and tests. */
  counts() { return { pictures: this.cells.size, loading: this.loading.size, waiting: this.queue.length, unavailable: this.unavailable.size }; }
  dispose() {
    this.disposed = true; clearTimeout(this.uploadTimer); clearTimeout(this.retryTimer);
    for (const controller of this.loading.values()) controller.abort();
    this.loading.clear(); this.queue = []; this.wanted.clear(); this.cells.clear();
    this.texture.dispose();
  }
}
