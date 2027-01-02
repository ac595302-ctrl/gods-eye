import { memo, useEffect } from 'react';
import type { FrontlineEdition } from '../../runtime/frontlineArchive';
import { controlInk, contestedInk } from '../../runtime/frontlineReplay';

function path(ring: number[]) {
  const result: {lat: number; lng: number}[] = [];
  for (let i = 0; i < ring.length - 2; i += 2) result.push({lat:ring[i+1], lng:ring[i]});
  return result;
}

// Render publisher polygons directly in the current terrain scene. The browser
// attaches all surfaces together and owns projection on zoom, tilt and pan.
export const FrontlinePolygons = memo(function FrontlinePolygons({ map, edition }: {
  map: HTMLElement | null; edition: FrontlineEdition;
}) {
  useEffect(() => {
    if (!map) return;
    const batch = map.ownerDocument.createDocumentFragment();
    const figures = edition.areas.map(area => {
      const polygon = map.ownerDocument.createElement('gmp-polygon-3d') as HTMLElement & {
        outerCoordinates: ReturnType<typeof path>;
        innerCoordinates: ReturnType<typeof path>[];
      };
      const color = area.kind === 'contested' ? contestedInk : controlInk;
      polygon.setAttribute('altitude-mode', 'clamp-to-ground');
      polygon.setAttribute('fill-color', color + (area.kind === 'contested' ? '68' : '48'));
      polygon.setAttribute('stroke-color', color);
      polygon.setAttribute('stroke-width', '1.6');
      polygon.setAttribute('data-edition', edition.date);
      polygon.outerCoordinates = path(area.rings[0]);
      if (area.rings.length > 1) polygon.innerCoordinates = area.rings.slice(1).map(path);
      batch.appendChild(polygon);
      return polygon;
    });
    map.appendChild(batch);
    return () => { for (const polygon of figures) polygon.remove(); };
  }, [map, edition]);
  return null;
});
