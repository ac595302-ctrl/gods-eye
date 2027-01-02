import { useEffect, useMemo, useRef } from 'react';
import type { LayerGlyphRow } from '../../runtime/layerGlyphs';
import type { MapLayerSymbol } from '../mapLayerSymbol';
import MapLayerGlyph from './MapLayerGlyph';

type Scene = ReturnType<typeof import('./layerGlyphRenderer').createLayerGlyphScene>;
/** Hosts the layers' record symbols: the hidden drawings the sheet is made from, and the overlay pass. Without WebGL it
 * reports so, and the records are the map's own markers again. */
export default function LayerGlyphScene({ map, rows, dots, onFailed }: { map: any; rows: readonly LayerGlyphRow[]; dots: boolean; onFailed(): void }) {
  const owner = useRef<Scene | null>(null), drawings = useRef<HTMLDivElement>(null), latest = useRef({ rows, dots }), failed = useRef(onFailed);
  latest.current = { rows, dots }; failed.current = onFailed;
  const enabled = rows.length > 0;
  const symbols = useMemo(() => [...new Map(rows.filter(row => row.symbol === undefined).map(row => [row.key, row])).values()].slice(0, 256), [rows]);
  const give = () => { const scene = owner.current; if (!scene) return; scene.showDots(latest.current.dots); scene.update(latest.current.rows);
    scene.symbols([...(drawings.current?.children || [])].flatMap(item => { const svg = item.firstElementChild, key = (item as HTMLElement).dataset.symbol; return svg && key ? [{ key, svg: svg as SVGSVGElement }] : []; })); };
  useEffect(() => {
    if (!map || !enabled) return;
    let gone = false;
    import('./layerGlyphRenderer').then(module => { if (gone) return; owner.current = module.createLayerGlyphScene(module.mapOverlay(map)); give(); }).catch(() => { if (!gone) failed.current(); });
    return () => { gone = true; owner.current?.dispose(); owner.current = null; };
  }, [map, enabled]);
  useEffect(give, [rows, dots]);
  // data-drawn-records: how many records the overlay draws, for checks (a canvas has no elements to count).
  return <div ref={drawings} hidden aria-hidden="true" data-drawn-records={rows.length}>{symbols.map(row => <i key={row.key} data-symbol={row.key}><MapLayerGlyph kind={row.key.slice(0, row.key.indexOf('|')) as MapLayerSymbol} color={row.color} count={row.count} label=""/></i>)}</div>;
}
