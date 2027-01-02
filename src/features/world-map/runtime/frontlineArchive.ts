/** Each polygon has one counterclockwise exterior followed by clockwise holes.
 * Rings are closed and store alternating longitude and latitude in degrees. */
export type FrontlineEdition = {
  date: string;
  source: string;
  url: string;
  license: string;
  areas: { kind: 'control' | 'contested' | 'front'; rings: number[][] }[];
};

type Archive = Pick<FrontlineEdition, 'source' | 'url' | 'license'> & {
  points: [number, number][];
  editions: Pick<FrontlineEdition, 'date' | 'areas'>[];
};

// This is a bundled, independently licensed database. Pin the exact bytes so
// the geometry, dates and source link always match the reviewed edition.
async function readArchive(): Promise<FrontlineEdition[]> {
  const response = await fetch('/assets/world-map/frontline-archive.json', {
    mode: 'same-origin',
    redirect: 'error',
    integrity: 'sha256-EFl48lHDO1M7f/Xq2qrRQ3gsClBqXYbIk/xzTOrGIoI=',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Historical area archive unavailable');
  const { source, url, license, points, editions }: Archive = await response.json();
  function expand(indices: number[]) {
    const ring: number[] = [];
    for (const index of indices) ring.push(points[index][0], points[index][1]);
    return ring;
  }
  return editions.map(({ date, areas }) => ({
    date, source, url, license,
    areas: areas.map(({ kind, rings }) => ({ kind, rings: rings.map(expand) })),
  }));
}

let archive: Promise<FrontlineEdition[]> | undefined;
export function loadFrontlineArchive(): Promise<FrontlineEdition[]> {
  return archive ??= readArchive().catch(error => {
    archive = undefined;
    throw error;
  });
}
