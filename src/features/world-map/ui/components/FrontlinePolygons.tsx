import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { FrontlineEdition } from '../../runtime/frontlineArchive';
import { controlInk, contestedInk } from '../../runtime/frontlineReplay';
import { mapOverlay, OVERLAY_ORDER } from './mapOverlay';
import { orbitalPoint, syncCameraToMap, type MapCamera } from './orbitalModelRenderer';

/** The archive contains local, closed lon/lat rings. Triangulate each exterior with its
 * own holes before batching by colour. Never connect separate settlement areas. */
export function territorialBatches(edition: FrontlineEdition) {
  const batches = new Map<string, { vertices:number[]; faces:number[]; edges:number[] }>();
  for (const area of edition.areas) {
    const ink = area.kind === 'contested' ? contestedInk : controlInk;
    const batch = batches.get(ink) ?? {vertices:[], faces:[], edges:[]};
    const rings = area.rings.map(ring => {
      const points: THREE.Vector2[] = [];
      for (let i = 0; i < ring.length - 2; i += 2) points.push(new THREE.Vector2(ring[i], ring[i+1]));
      return points;
    });
    const offset = batch.vertices.length / 3;
    for (const face of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) {
      for (const i of face) batch.faces.push(offset + i);
    }
    for (const ring of rings) {
      const points = ring.map(p => orbitalPoint(p.y, p.x, 120));
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i+1) % points.length];
        batch.vertices.push(a.x, a.y, a.z);
        batch.edges.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    batches.set(ink, batch);
  }
  return batches;
}

// Draw above the basemap colour treatment, below event symbols. One existing
// context, no animation loop, and at most one fill and one stroke per colour.
export const FrontlinePolygons = memo(function FrontlinePolygons({ map, edition }: {
  map: HTMLElement | null; edition: FrontlineEdition;
}) {
  const batches = useMemo(() => territorialBatches(edition), [edition]);
  useEffect(() => {
    if (!map) return;
    const overlay = mapOverlay(map as MapCamera);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, .05, 150_000_000);
    // Mask the far side with a slightly inset ellipsoid so long chords stay visible.
    const mask = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshBasicMaterial({colorWrite:false}));
    mask.scale.set(6369000,6369000,6348000);
    scene.add(mask);
    const objects: Array<{geometry:THREE.BufferGeometry; material:THREE.Material}> = [mask];
    for (const [ink, data] of batches) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(data.vertices,3));
      geometry.setIndex(data.faces);
      const contested = ink === contestedInk;
      const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color:ink, opacity:contested ? .55 : .34, transparent:true, depthWrite:false, side:THREE.DoubleSide,
      }));
      fill.material.forceSinglePass = true;
      fill.renderOrder = contested ? 2 : 1;
      const edge = new LineSegments2(new LineSegmentsGeometry().setPositions(data.edges),
        new LineMaterial({color:ink, linewidth:contested ? 2.2 : 1.55, transparent:true, depthWrite:false}));
      edge.renderOrder = contested ? 4 : 3;
      scene.add(fill,edge);
      objects.push(fill,edge);
    }
    const remove = overlay.add({order:OVERLAY_ORDER.surface + .5,draw({view,width,height,renderer}){
      if (syncCameraToMap(camera,view,width,height)) renderer.render(scene,camera);
    }});
    overlay.schedule();
    return () => {
      remove();
      for (const {geometry,material} of objects) { geometry.dispose(); material.dispose(); }
      overlay.schedule();
    };
  }, [map,batches]);
  return <span hidden data-edition={edition.date} data-areas={edition.areas.length}
    data-territorial-triangles={[...batches.values()].reduce((sum,b)=>sum+b.faces.length/3,0)}/>;
});
