import { type MapPictureReference, readReportMapPicture } from './reportMapPictures';

type Preview = { src: string; ratio: number };
type Entry = { owner: AbortController; result: Promise<Preview>; users: number; src?: string };

/** One visible preview per exact version, regardless of how many paragraphs
 * reference it. Serialize load and digest to bound peak image allocations.
 * Downloads do not use this pool. No persistent cache or validity timeout. */
export function mapPreviewPool(read = readReportMapPicture) {
  const entries = new Map<string, Entry>();
  let prior = Promise.resolve();
  return (ref: MapPictureReference) => {
    const key = [ref.pin.objectId, ref.pin.revision, ref.pin.sources[0].version, ref.citation.image].join('/');
    function create(): Entry {
      const owner = new AbortController();
      const result = prior.then(async () => {
        owner.signal.throwIfAborted();
        const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]);
        const { bytes, width, height } = await read(ref, signal);
        signal.throwIfAborted();
        const src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
        entry.src = src;
        return { src, ratio: width / height };
      });
      const entry: Entry = { result, owner, users: 0 };
      prior = result.then(() => undefined, () => undefined);
      entries.set(key, entry);
      return entry;
    }
    const entry = entries.get(key) || create();
    entry.users++;
    let held = true;
    return {
      result: entry.result,
      release() {
        if (!held) return;
        held = false;
        if (--entry.users) return;
        entries.delete(key);
        entry.owner.abort();
        if (entry.src) URL.revokeObjectURL(entry.src);
      },
    };
  };
}

export const acquireMapPreview = mapPreviewPool();
