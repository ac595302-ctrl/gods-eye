import { z } from 'zod';
import {
  MAX_SPEC_NODES,
  countSceneSpecNodes,
  nodeSceneSpecSchema,
  type NodeSceneSpec,
} from './nodeSceneSpec';
import { sceneCount, type CloudPart, type NodeScene, type Vec3 } from '../components/nodeEngine/nodeScene';
import {splatCaptureSchema, type SplatOrient} from '../components/nodeEngine/splat/splatCapture';

const finiteCoord = z.number().finite().min(-100000).max(100000);
const vec3Schema = z.array(finiteCoord).length(3).transform((v): Vec3 => [v[0], v[1], v[2]]);

export const composedConstructSchema = z
  .object({
    constructId: z.string().trim().min(1).max(120).regex(/^[-\w.:]+$/),
    label: z.string().trim().min(1).max(160),
    visible: z.boolean(),
    locked: z.boolean(),
    offset: vec3Schema,
    scale: z.number().finite().min(0.05).max(20),
    spec: nodeSceneSpecSchema.optional(),
    capture: splatCaptureSchema.optional(),
    memberRecordIds: z.array(z.string().trim().min(1).max(300)).min(1).max(200).optional(),
    sharedAssetRef: z
      .object({
        recordId: z.string().trim().min(1).max(180),
        sourceId: z.string().trim().min(1).max(300),
        namespace: z.string().trim().min(1).max(100),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (!item.spec && !item.memberRecordIds?.length && !item.capture) {
      ctx.addIssue({ code: 'custom', message: 'A construct requires either a procedural spec or canonical member record IDs.' });
    }
    if (item.capture && (item.spec || item.memberRecordIds)) {
      ctx.addIssue({code: 'custom', message: 'A capture is a separate construct, not procedural geometry or a record group.'});
    }
    if (item.memberRecordIds && new Set(item.memberRecordIds).size !== item.memberRecordIds.length) {
      ctx.addIssue({ code: 'custom', message: 'Construct member record IDs must be distinct.' });
    }
  });

export type ComposedConstruct = z.infer<typeof composedConstructSchema>;

export const nodePresentationOverrideSchema = z
  .object({
    objectId: z.string().trim().min(1).max(300),
    position: vec3Schema,
    originalPosition: vec3Schema,
    isDataPositioned: z.boolean().optional(),
  })
  .strict();

export type NodePresentationOverride = z.infer<typeof nodePresentationOverrideSchema>;

export const MAX_COMPOSED_CONSTRUCTS = 24;

export const composedSceneStateSchema = z
  .object({
    version: z.literal('neural-composed-scene/v1'),
    title: z.string().trim().min(1).max(160),
    constructs: z.array(composedConstructSchema).min(1).max(MAX_COMPOSED_CONSTRUCTS),
    activeConstructId: z.string().trim().min(1).max(120).nullable(),
    nodeOverrides: z.record(z.string().min(1).max(300), nodePresentationOverrideSchema).default({}),
  })
  .strict()
  .superRefine((scene, ctx) => {
    const ids = scene.constructs.map((c) => c.constructId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: 'Construct IDs in a composed scene must be unique.' });
    }
    if (scene.activeConstructId && !ids.includes(scene.activeConstructId)) {
      ctx.addIssue({ code: 'custom', message: 'activeConstructId must reference a construct in the scene.' });
    }
    const totalProcedural = scene.constructs.reduce((sum, c) => {
      if (!c.spec) return sum;
      return (
        sum +
        c.spec.points.length +
        c.spec.parts.reduce((pSum, part) => pSum + part.count * (part.repeat?.times || 1) * (part.mirror ? 2 : 1), 0)
      );
    }, 0);
    if (totalProcedural > MAX_SPEC_NODES) {
      ctx.addIssue({ code: 'custom', message: `Total composed scene nodes (${totalProcedural}) exceed ${MAX_SPEC_NODES}.` });
    }
  });

export type ComposedSceneState = z.infer<typeof composedSceneStateSchema>;

/** All canonical dependencies are admission parents, including saved constructs
 * whose procedural geometry is embedded in a composition. Never truncate grants. */
export function composedSceneParentRecordIds(scene: ComposedSceneState, inherited: string[] = []): string[] {
  const ids = [...new Set([
    ...inherited,
    ...scene.constructs.flatMap(c => [...(c.memberRecordIds || []), ...(c.sharedAssetRef ? [c.sharedAssetRef.recordId] : [])]),
    ...Object.keys(scene.nodeOverrides),
  ])];
  if (ids.length > 200) throw Error('This scene has more than 200 canonical parents. Narrow the scene before saving; no source grants were omitted.');
  return ids;
}

export interface SceneEditorHistory {
  past: ComposedSceneState[];
  present: ComposedSceneState;
  future: ComposedSceneState[];
}

const MAX_UNDO_STEPS = 80;

export function createEmptySceneHistory(title = 'Composed scene'): SceneEditorHistory {
  return {
    past: [],
    present: {
      version: 'neural-composed-scene/v1',
      title,
      constructs: [],
      activeConstructId: null,
      nodeOverrides: {},
    },
    future: [],
  };
}

/** A view that is not made of constructs (a 3D model, a table, a sequence) took the scene's place. The constructs leave
 * the scene, so Scene parts, Save and Export speak about what is on the screen; one Undo brings them back. */
export function leaveConstructScene(history: SceneEditorHistory): SceneEditorHistory {
  if (!history.present.constructs.some(construct => construct.spec)) return history;
  return commitEdit(history, createEmptySceneHistory().present);
}

export function createSceneHistoryFromConstruct(construct: ComposedConstruct, title?: string): SceneEditorHistory {
  return {
    past: [],
    present: {
      version: 'neural-composed-scene/v1',
      title: (title || construct.label).slice(0, 160),
      constructs: [construct],
      activeConstructId: construct.constructId,
      nodeOverrides: {},
    },
    future: [],
  };
}

// Preserve access to any older over-capacity drafts so the user can remove
// constructs, but never add another or restore a larger over-capacity scene.
function canChangeConstructCount(current: ComposedSceneState, next: ComposedSceneState) {
  return next.constructs.length <= Math.max(MAX_COMPOSED_CONSTRUCTS, current.constructs.length);
}

function commitEdit(history: SceneEditorHistory, next: ComposedSceneState): SceneEditorHistory {
  if (!canChangeConstructCount(history.present, next)) return history;
  if (JSON.stringify(history.present) === JSON.stringify(next)) return history;
  return {
    past: [...history.past.slice(-(MAX_UNDO_STEPS - 1)), history.present],
    present: next,
    future: [],
  };
}

export function canUndoScene(history: SceneEditorHistory): boolean {
  const previous = history.past.at(-1);
  return !!previous && canChangeConstructCount(history.present, previous);
}

export function canRedoScene(history: SceneEditorHistory): boolean {
  const next = history.future[0];
  return !!next && canChangeConstructCount(history.present, next);
}

export function undoSceneEdit(history: SceneEditorHistory): SceneEditorHistory {
  if (!canUndoScene(history)) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future.slice(0, MAX_UNDO_STEPS - 1)],
  };
}

export function redoSceneEdit(history: SceneEditorHistory): SceneEditorHistory {
  if (!canRedoScene(history)) return history;
  const [next, ...rest] = history.future;
  return {
    past: [...history.past.slice(-(MAX_UNDO_STEPS - 1)), history.present],
    present: next,
    future: rest,
  };
}

export function selectActiveConstruct(history: SceneEditorHistory, constructId: string | null): SceneEditorHistory {
  if (constructId && !history.present.constructs.some((c) => c.constructId === constructId)) return history;
  return {
    ...history,
    present: { ...history.present, activeConstructId: constructId },
  };
}

export function addConstructToScene(
  history: SceneEditorHistory,
  construct: Omit<ComposedConstruct, 'offset' | 'scale' | 'visible' | 'locked'> &
    Partial<Pick<ComposedConstruct, 'offset' | 'scale' | 'visible' | 'locked'>>,
): SceneEditorHistory {
  const existingCount = history.present.constructs.length;
  const defaultOffset: [number, number, number] =
    construct.offset || (existingCount === 0 ? [0, 0, 0] : [existingCount * 3.2, 0, 0]);
  const full: ComposedConstruct = {
    constructId: construct.constructId,
    label: construct.label.slice(0, 160),
    visible: construct.visible ?? true,
    locked: construct.locked ?? false,
    offset: defaultOffset,
    scale: construct.scale ?? 1,
    ...(construct.spec ? { spec: construct.spec } : {}),
    ...(construct.capture ? {capture: construct.capture} : {}),
    ...(construct.memberRecordIds ? { memberRecordIds: [...new Set(construct.memberRecordIds)] } : {}),
    ...(construct.sharedAssetRef ? { sharedAssetRef: construct.sharedAssetRef } : {}),
  };
  const constructs = [...history.present.constructs.filter((c) => c.constructId !== full.constructId), full];
  const title =
    constructs.length === 1
      ? full.label
      : `${constructs[0].label} + ${constructs.length - 1} construct${constructs.length - 1 === 1 ? '' : 's'}`.slice(0, 160);
  return commitEdit(history, {
    ...history.present,
    title,
    constructs,
    activeConstructId: full.constructId,
  });
}

/** Capture orientation is metadata until the separate renderer is qualified. */
export function orientCaptureInScene(history:SceneEditorHistory,id:string,orient:SplatOrient):SceneEditorHistory {
 const current=history.present.constructs.find(c=>c.constructId===id);
 if(!current?.capture||current.locked||current.capture.orient===orient)return history;
 return commitEdit(history,{...history.present,constructs:history.present.constructs.map(c=>c===current?{...c,capture:{...c.capture!,orient}}:c)});
}

/** Refines ONLY the target construct's spec while leaving all sibling constructs
 * and their instance transforms untouched. */
export function refineConstructInScene(
  history: SceneEditorHistory,
  constructId: string,
  nextSpec: NodeSceneSpec,
  nextLabel?: string,
): SceneEditorHistory {
  const target = history.present.constructs.find((c) => c.constructId === constructId);
  if (!target || target.locked) return history;
  const constructs = history.present.constructs.map((c) =>
    c.constructId === constructId
      ? {
          ...c,
          label: (nextLabel || nextSpec.title || c.label).slice(0, 160),
          spec: nextSpec,
          // Editing an instance detaches its geometry from mutating a shared library asset;
          // the shared asset in Unified Memory is never overwritten by an instance edit.
        }
      : c,
  );
  return commitEdit(history, { ...history.present, constructs });
}

export function transformConstructInScene(
  history: SceneEditorHistory,
  constructId: string,
  patch: {
    offset?: [number, number, number];
    scale?: number;
    label?: string;
    visible?: boolean;
    locked?: boolean;
  },
): SceneEditorHistory {
  const target = history.present.constructs.find((c) => c.constructId === constructId);
  if (!target) return history;
  if (target.locked && patch.locked === undefined && (patch.offset !== undefined || patch.scale !== undefined)) {
    return history;
  }
  const constructs = history.present.constructs.map((c) =>
    c.constructId === constructId
      ? {
          ...c,
          ...(patch.offset ? { offset: patch.offset } : {}),
          ...(patch.scale !== undefined ? { scale: Math.max(0.05, Math.min(20, patch.scale)) } : {}),
          ...(patch.label !== undefined && patch.label.trim() ? { label: patch.label.trim().slice(0, 160) } : {}),
          ...(patch.visible !== undefined ? { visible: patch.visible } : {}),
          ...(patch.locked !== undefined ? { locked: patch.locked } : {}),
        }
      : c,
  );
  return commitEdit(history, { ...history.present, constructs });
}

/** Reversibly groups canonical record nodes into an independently selectable and
 * movable construct. Never merges canonical entity identities in Unified Memory. */
export function groupCanonicalRecordsIntoConstruct(
  history: SceneEditorHistory,
  input: { constructId: string; label: string; memberRecordIds: string[] },
): SceneEditorHistory {
  const uniqueIds = [...new Set(input.memberRecordIds.map((id) => id.trim()).filter(Boolean))].slice(0, 200);
  if (!uniqueIds.length) return history;
  const nextConstruct: ComposedConstruct = {
    constructId: input.constructId,
    label: input.label.trim().slice(0, 160) || `Group (${uniqueIds.length} records)`,
    visible: true,
    locked: false,
    offset: [0, 0, 0],
    scale: 1,
    memberRecordIds: uniqueIds,
  };
  const constructs = [...history.present.constructs.filter((c) => c.constructId !== input.constructId), nextConstruct];
  return commitEdit(history, {
    ...history.present,
    title: history.present.title || nextConstruct.label,
    constructs,
    activeConstructId: nextConstruct.constructId,
  });
}

/** Ungroups a canonical record-group construct, preserving any accumulated construct
 * translation on its member nodes as presentation overrides while keeping canonical
 * entities distinct. */
export function ungroupConstructInScene(
  history: SceneEditorHistory,
  constructId: string,
  currentBasePositions?: ReadonlyMap<string, [number, number, number]>,
): SceneEditorHistory {
  const target = history.present.constructs.find((c) => c.constructId === constructId);
  if (!target || target.locked) return history;
  const nextOverrides = { ...history.present.nodeOverrides };
  if (target.memberRecordIds?.length && target.offset.some((v) => v !== 0)) {
    for (const objectId of target.memberRecordIds) {
      const existing = nextOverrides[objectId];
      const base = existing?.position || currentBasePositions?.get(objectId) || [0, 0, 0];
      const orig = existing?.originalPosition || currentBasePositions?.get(objectId) || [0, 0, 0];
      nextOverrides[objectId] = {
        objectId,
        position: [base[0] + target.offset[0], base[1] + target.offset[1], base[2] + target.offset[2]],
        originalPosition: orig,
        ...(existing?.isDataPositioned ? { isDataPositioned: true } : {}),
      };
    }
  }
  const constructs = history.present.constructs.filter((c) => c.constructId !== constructId);
  const activeConstructId =
    history.present.activeConstructId === constructId ? constructs[0]?.constructId ?? null : history.present.activeConstructId;
  return commitEdit(history, {
    ...history.present,
    constructs,
    activeConstructId,
    nodeOverrides: nextOverrides,
  });
}

export function removeConstructFromScene(history: SceneEditorHistory, constructId: string): SceneEditorHistory {
  const target = history.present.constructs.find((c) => c.constructId === constructId);
  if (!target || target.locked) return history;
  const constructs = history.present.constructs.filter((c) => c.constructId !== constructId);
  const activeConstructId =
    history.present.activeConstructId === constructId ? constructs[0]?.constructId ?? null : history.present.activeConstructId;
  return commitEdit(history, {
    ...history.present,
    constructs,
    activeConstructId,
  });
}

export function moveCanonicalNodePresentation(
  history: SceneEditorHistory,
  input: {
    objectId: string;
    position: [number, number, number];
    originalPosition: [number, number, number];
    isDataPositioned?: boolean;
  },
): SceneEditorHistory {
  const existing = history.present.nodeOverrides[input.objectId];
  const override: NodePresentationOverride = {
    objectId: input.objectId,
    position: input.position,
    originalPosition: existing?.originalPosition || input.originalPosition,
    ...(existing?.isDataPositioned || input.isDataPositioned ? { isDataPositioned: true } : {}),
  };
  return commitEdit(history, {
    ...history.present,
    nodeOverrides: {
      ...history.present.nodeOverrides,
      [input.objectId]: override,
    },
  });
}

export function resetCanonicalNodePresentation(
  history: SceneEditorHistory,
  objectId: string,
): { history: SceneEditorHistory; restoredPosition: [number, number, number] | null } {
  const existing = history.present.nodeOverrides[objectId];
  if (!existing) return { history, restoredPosition: null };
  const { [objectId]: _removed, ...rest } = history.present.nodeOverrides;
  return {
    history: commitEdit(history, {
      ...history.present,
      nodeOverrides: rest,
    }),
    restoredPosition: existing.originalPosition,
  };
}

/** Computes effective presentation world positions for canonical map nodes from
 * individual node overrides plus any visible record-group construct offsets. */
export function computeEffectiveCanonicalPositions(
  state: ComposedSceneState,
  basePositions: ReadonlyMap<string, [number, number, number]>,
): Map<string, [number, number, number]> {
  const result = new Map<string, [number, number, number]>();
  for (const [objectId, override] of Object.entries(state.nodeOverrides)) {
    result.set(objectId, [...override.position]);
  }
  for (const construct of state.constructs) {
    if (!construct.visible || !construct.memberRecordIds?.length) continue;
    const [dx, dy, dz] = construct.offset;
    if (dx === 0 && dy === 0 && dz === 0) continue;
    for (const objectId of construct.memberRecordIds) {
      const current = result.get(objectId) || basePositions.get(objectId);
      if (!current) continue;
      result.set(objectId, [current[0] + dx, current[1] + dy, current[2] + dz]);
    }
  }
  return result;
}

export function constructDeclaredNodeCount(construct: ComposedConstruct): number {
  if (construct.spec) return countSceneSpecNodes(construct.spec);
  return construct.memberRecordIds?.length || 0;
}

/** Merges multiple built NodeScenes (one per visible procedural construct) into a single
 * combined NodeScene with per-construct spatial offsets and scales applied, so all constructs
 * render together on the canonical Neural Map Three.js canvas without mutating their specs. */
export function composeBuiltConstructScenes(
  entries: ReadonlyArray<{ construct: ComposedConstruct; scene: NodeScene }>,
  sceneTitle?: string,
): NodeScene | null {
  const visible = entries.filter((entry) => entry.construct.visible);
  if (!visible.length) return null;

  if (
    visible.length === 1 &&
    visible[0].construct.offset.every((v) => v === 0) &&
    visible[0].construct.scale === 1
  ) {
    return visible[0].scene;
  }

  // Convert each entry to an expanded per-particle representation or unified cloud/nodes buffer.
  // Because NodeScene uses either `cloud` (part-indexed particles) or `nodes` (individual descriptors),
  // we unify multi-construct geometry into a single `cloud` (where single-node descriptors become 1-particle parts)
  // so 100k+ particle scenes stay zero-per-particle-JS-object!
  let totalCount = 0;
  const parts: CloudPart[] = [];
  const groups: NonNullable<NodeScene['groups']> = [];
  const seenGroups = new Set<string>();
  const linkPairs: number[] = [];

  const perEntryCounts = visible.map(({ scene }) => sceneCount(scene));
  totalCount = perEntryCounts.reduce((a, b) => a + b, 0);
  if (!totalCount || totalCount > MAX_SPEC_NODES) return null;

  const partIndices = new Uint32Array(totalCount);
  const positions = new Float32Array(totalCount * 3);
  const normals = new Float32Array(totalCount * 3);
  let hasAnyNormals = false;
  // Interior culling and exact surface curvature travel with each construct (curvature is 1/length, so it scales by 1/s).
  const hidden = new Uint8Array(totalCount), shape = new Float32Array(totalCount * 6);
  let hasAnyHidden = false, hasAnyShape = false;
  // Constructs without exact curvature (a mesh, a saved snapshot): the renderer estimates it for these node ranges.
  const shapeInexact: Array<[number, number]> = [];

  let cursor = 0;
  for (let entryIdx = 0; entryIdx < visible.length; entryIdx++) {
    const { construct, scene } = visible[entryIdx];
    const count = perEntryCounts[entryIdx];
    const formation = scene.formations[0];
    const [dx, dy, dz] = construct.offset;
    const s = construct.scale;
    // Part trims start in built units. The combined buffer uses the already fitted positions.
    const trimScale = (formation.fit?.scale ?? 1) * s;
    const prefix = `${construct.constructId}:`;

    for (const g of scene.groups || []) {
      const gid = prefix + g.id;
      if (!seenGroups.has(gid)) {
        seenGroups.add(gid);
        groups.push({ ...g, id: gid, label: `${construct.label} · ${g.label}` });
      }
    }

    if (scene.cloud) {
      const partBase = parts.length;
      for (const p of scene.cloud.parts) {
        parts.push({
          ...p,
          id: prefix + p.id,
          label: `${construct.label} · ${p.label}`,
          group: p.group ? prefix + p.group : undefined,
          ...(p.round === undefined ? {} : { round: p.round * trimScale }),
          ...(p.roundEdges ? { roundEdges: p.roundEdges.map(radius => radius * trimScale) as Vec3 } : {}),
          ...(p.torusTrim ? { torusTrim: { axis: p.torusTrim.axis, outer: p.torusTrim.outer * trimScale, tube: p.torusTrim.tube * trimScale } } : {}),
        });
      }
      for (let i = 0; i < count; i++) {
        partIndices[cursor + i] = partBase + scene.cloud.part[i];
      }
    } else {
      const partBase = parts.length;
      for (let i = 0; i < scene.nodes.length; i++) {
        const n = scene.nodes[i];
        parts.push({
          ...n,
          id: prefix + n.id,
          label: `${construct.label} · ${n.label}`,
          group: n.group ? prefix + n.group : undefined,
        });
        partIndices[cursor + i] = partBase + i;
      }
    }

    for (let i = 0; i < count; i++) {
      const srcAt = i * 3;
      const dstAt = (cursor + i) * 3;
      positions[dstAt] = formation.positions[srcAt] * s + dx;
      positions[dstAt + 1] = formation.positions[srcAt + 1] * s + dy;
      positions[dstAt + 2] = formation.positions[srcAt + 2] * s + dz;
      if (formation.normals) {
        hasAnyNormals = true;
        normals[dstAt] = formation.normals[srcAt];
        normals[dstAt + 1] = formation.normals[srcAt + 1];
        normals[dstAt + 2] = formation.normals[srcAt + 2];
      }
      if (formation.hidden?.[i]) { hidden[cursor + i] = 1; hasAnyHidden = true; }
      if (formation.shape) {
        hasAnyShape = true;
        const factor = (formation.shapeScale ?? 1) / (s || 1);
        for (let k = 0; k < 6; k++) shape[(cursor + i) * 6 + k] = formation.shape[i * 6 + k] * factor;
      }
    }

    if (!formation.shape && count) shapeInexact.push([cursor, cursor + count]);

    const srcLinks = formation.links ?? scene.links;
    if (srcLinks) {
      for (let i = 0; i < srcLinks.length; i += 2) {
        linkPairs.push(cursor + srcLinks[i], cursor + srcLinks[i + 1]);
      }
    }

    cursor += count;
  }

  const anyData = visible.some(({ scene }) => scene.basis?.kind === 'source' || scene.basis?.kind === 'calculation');
  return {
    version: 1,
    title: sceneTitle || visible.map((v) => v.construct.label).join(' + ').slice(0, 160),
    space: visible[0].scene.space,
    source: `Composed scene (${visible.length} constructs)`,
    legend: visible.map((v) => `${v.construct.label} (${constructDeclaredNodeCount(v.construct).toLocaleString()} nodes)`).join(' · '),
    nodes: [],
    ...(groups.length ? { groups } : {}),
    ...(linkPairs.length ? { links: new Uint32Array(linkPairs) } : {}),
    solid: visible.every(({ scene }) => Boolean(scene.solid)),
    basis: {
      kind: anyData ? 'calculation' : 'illustration',
      note: `Composed scene of ${visible.length} independent constructs. Spatial grouping is presentation composition and never merges canonical entities.`,
    },
    cloud: {
      parts,
      part: partIndices,
    },
    formations: [
      {
        id: 'composed-scene',
        label: 'Composed scene',
        description: `${visible.length} independent constructs arranged with per-construct transforms.`,
        axes: [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }],
        positions,
        ...(hasAnyNormals ? { normals } : {}),
        ...(hasAnyHidden ? { hidden } : {}),
        ...(hasAnyShape ? { shape, ...(shapeInexact.length ? { shapeInexact } : {}) } : {}),
      },
    ],
  };
}

/** Concise read-only summary so Neural Map Analysis sees the exact same current scene as Build. */
export function summarizeSceneForAnalysis(state: ComposedSceneState): string {
  const lines: string[] = [];
  if (state.constructs.length) {
    lines.push(
      `Current Neural Map Build scene "${state.title}" (${state.constructs.length} construct${
        state.constructs.length === 1 ? '' : 's'
      }; presentation composition only, never entity merging):`,
    );
    for (const c of state.constructs) {
      lines.push(
        `- ${c.label} [${c.constructId}] · ${constructDeclaredNodeCount(c).toLocaleString()} nodes · ${
          c.visible ? 'visible' : 'hidden'
        }${c.locked ? ' · locked' : ''} · offset [${c.offset.map((v) => Number(v.toFixed(2))).join(', ')}]${
          c.capture ? ` · retained ${c.capture.format} capture (${c.capture.splatCount.toLocaleString()} splats; drawn as an even sample, base colour only; excluded from CAD; original bytes not model input)` : c.memberRecordIds?.length ? ` · groups ${c.memberRecordIds.length} canonical records` : ''
        }`,
      );
    }
  }
  const overrides = Object.values(state.nodeOverrides);
  if (overrides.length) {
    lines.push(
      `Manual canonical node presentation overrides (${overrides.length} moved; source data unchanged): ${overrides
        .slice(0, 12)
        .map(
          (o) =>
            `${o.objectId} -> [${o.position.map((v) => Math.round(v)).join(', ')}]${
              o.isDataPositioned ? ' (data-positioned record; presentation-only offset)' : ''
            }`,
        )
        .join('; ')}`,
    );
  }
  return lines.join('\n');
}
