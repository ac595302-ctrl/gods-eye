import { useEffect, useMemo } from 'react';
import { infrastructure, useInfrastructure, useInfrastructureScene } from '../infrastructureLayers';
import { useElevationLines } from '../elevationLayer';
import { nearestCable, type CableLanding } from '../../runtime/cableNetwork';
import type { OverlayLineLayer } from './categoryModelRenderer';
import type { MapTheme } from '../mapThemes';
import type { MapLayerHealth } from '../layerRegistry';
import { cableInsight, contourInsight, plateInsight } from '../../runtime/layerInsights';
import { publishLayerInsights } from '../layerInsightStore';

/** Loaded only while a cable or plate layer is on, so the World Map's first view does not carry the cable code
 * (route closure budget). Computes the infrastructure lines and stations and hands them, with a click picker, to the
 * globe; renders nothing itself. */
export type InfrastructureOutput = { lines: OverlayLineLayer[]; landings: CableLanding[]; pick(lat: number, lng: number, range: number): { id: string; name: string; lengthKm: number | null; objectId: string } | null };

export default function InfrastructureScene({ cablesOn, platesOn, elevationOn = false, theme, center, range, landingLimit, onScene, onHealth }: { cablesOn: boolean; platesOn: boolean; elevationOn?: boolean; theme: MapTheme; center: { lat: number; lng: number }; range: number; landingLimit: number;
  onScene(scene: InfrastructureOutput | null): void; onHealth?(id: string, health: MapLayerHealth): void }) {
  const scene = useInfrastructureScene({ cablesOn, platesOn, theme, center, range, landingLimit });
  const elevation = useElevationLines({ on: elevationOn, center, range, color: theme.palette.contour, depthColor: theme.palette.depth });
  const lines = useMemo(() => elevation.lines.length ? [...elevation.lines, ...scene.lines] : scene.lines, [elevation.lines, scene.lines]);
  const output = useMemo<InfrastructureOutput>(() => ({ lines, landings: scene.landings, pick(lat, lng, viewRange) {
    if (!cablesOn || !scene.cables.length) return null;
    const hit = nearestCable(scene.cables, lat, lng, Math.max(12, Math.min(400, viewRange / 1000 * .014)));
    if (!hit) return null;
    infrastructure.selectCable(hit.cable.id);
    return { id: hit.cable.id, name: hit.cable.name, lengthKm: hit.cable.lengthKm, objectId: hit.cable.objectId };
  } }), [lines, scene.landings, scene.cables, cablesOn]);
  useEffect(() => { onScene(output); }, [output, onScene]);
  useEffect(() => () => onScene(null), [onScene]);
  useEffect(() => {
    for (const [id, key] of [['worldCables', 'cables'], ['worldTectonicPlates', 'plates']] as const) { const health = scene.health[key]; if (health) onHealth?.(id, { ...health, updatedAt: Date.now() }); }
  }, [scene.health.cables?.state, scene.health.cables?.count, scene.health.plates?.state, scene.health.plates?.count, onHealth]);
  useEffect(() => { if (elevation.health && elevation.health.state !== 'idle') onHealth?.('worldElevation', { ...elevation.health, updatedAt: Date.now() } as MapLayerHealth); }, [elevation.health?.state, elevation.health?.count, elevation.health?.message, onHealth]);
  // The layers' own views in Data layers (layerInsights.ts), from the kept revisions and the contours in view.
  const store = useInfrastructure();
  useEffect(() => {
    const cables = cablesOn && store.cables?.state === 'ready' ? store.cables : null, plates = platesOn && store.plates?.state === 'ready' ? store.plates : null;
    publishLayerInsights({
      worldCables: cables ? { kind: 'built', insight: cableInsight(cables.cables, cables.landings, { live: theme.palette.cable, cut: theme.palette.outage }) } : null,
      worldTectonicPlates: plates ? { kind: 'built', insight: plateInsight(plates.plates, plates.boundaries, { ridge: theme.palette.plate, subduction: theme.palette.subduction }) } : null,
      worldElevation: elevationOn && elevation.levels.length ? { kind: 'built', insight: contourInsight(elevation.levels, theme.palette.contour, theme.palette.depth) } : null,
    });
  }, [cablesOn, platesOn, elevationOn, store.cables, store.plates, elevation.levels, theme]);
  useEffect(() => () => publishLayerInsights({ worldCables: null, worldTectonicPlates: null, worldElevation: null }), []);
  return null;
}
