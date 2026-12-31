/** Small presentation state, separate from canonical graph snapshots and WebGL. */
const KEY = 'neural-map-view-preferences-v1';
const LIMITS = [50, 100, 250, 500, 1000, 1200, 5000, 10000, 100000];
const MODES = ['all', 'connected', 'high-signal', 'entities-events', 'evidence'];
export type NeuralCameraPose = { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } };
export type NeuralViewState = { workspaceId: string; nodeLimit?: number; requestKey?: string; camera?: NeuralCameraPose; overviewCamera?:NeuralCameraPose; selectedNodeId?: string | null; focusedClusterId?: string | null; visibility?: string; visualAffinities?: boolean; storyLayoutVersion?:1; storyDistance?:number };
const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256;
const vector = (value: unknown) => !!value && typeof value === 'object' && ['x', 'y', 'z'].every(key => Number.isFinite((value as Record<string, unknown>)[key]) && Math.abs(Number((value as Record<string, unknown>)[key])) < 1e7);
export function validNeuralCameraPose(value: unknown): value is NeuralCameraPose {
  const pose = value as NeuralCameraPose | undefined;
  return !!pose && vector(pose.position) && vector(pose.target) && Math.hypot(pose.position.x - pose.target.x, pose.position.y - pose.target.y, pose.position.z - pose.target.z) > .01;
}
function sanitize(item: NeuralViewState): NeuralViewState | null {
  if (!item || !validId(item.workspaceId)) return null;
  return { workspaceId: item.workspaceId,
    ...(LIMITS.includes(Number(item.nodeLimit)) ? { nodeLimit: item.nodeLimit } : {}),
    ...(typeof item.requestKey === 'string' && item.requestKey.length <= 20000 ? { requestKey: item.requestKey } : {}),
    ...(validNeuralCameraPose(item.camera) ? { camera: { position: { ...item.camera.position }, target: { ...item.camera.target } } } : {}),
    ...(validNeuralCameraPose(item.overviewCamera)?{overviewCamera:{position:{...item.overviewCamera.position},target:{...item.overviewCamera.target}}}:{}),
    ...(item.selectedNodeId === null || validId(item.selectedNodeId) ? { selectedNodeId: item.selectedNodeId } : {}),
    ...(item.focusedClusterId === null || validId(item.focusedClusterId) ? { focusedClusterId: item.focusedClusterId } : {}),
    ...(item.storyLayoutVersion===1?{storyLayoutVersion:1 as const}:{}),
    ...(Number.isFinite(item.storyDistance)&&Number(item.storyDistance)>0&&Number(item.storyDistance)<1e7?{storyDistance:item.storyDistance}:{}),
    ...(MODES.includes(String(item.visibility)) ? { visibility: item.visibility } : {}),
    ...(typeof item.visualAffinities === 'boolean' ? { visualAffinities: item.visualAffinities } : {}),
  };
}
function read(): NeuralViewState[] {
  try { const value = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(value) ? value.map(sanitize).filter((item): item is NeuralViewState => !!item).slice(-8) : []; } catch { return []; }
}
export function readNeuralViewState(workspaceId: string, requestKey: string): NeuralViewState {
  const saved = read().find(item => item.workspaceId === workspaceId);
  return saved?.requestKey === requestKey ? saved : { workspaceId, nodeLimit: saved?.nodeLimit };
}
export function readNeuralNodeLimit(workspaceId: string) { return read().find(item => item.workspaceId === workspaceId)?.nodeLimit; }
export function rememberNeuralViewState(workspaceId: string, patch: Omit<Partial<NeuralViewState>, 'workspaceId'>) {
  if (!validId(workspaceId)) return;
  try {
    const value = read(), previous = value.find(item => item.workspaceId === workspaceId);
    const base = patch.requestKey !== undefined && patch.requestKey !== previous?.requestKey ? { nodeLimit: previous?.nodeLimit } : previous;
    const next = sanitize({ ...base, ...patch, workspaceId });
    if (!next) return;
    localStorage.setItem(KEY, JSON.stringify([...value.filter(item => item.workspaceId !== workspaceId), next].slice(-8)));
  } catch { /* Storage denial never blocks navigation. */ }
}
export function rememberNeuralNodeLimit(workspaceId: string, nodeLimit: number) {
  if (LIMITS.includes(nodeLimit)) rememberNeuralViewState(workspaceId, { nodeLimit });
}
/** Debounce camera-only writes. Capture on hide/unmount too; never copy graph data here. */
export function createNeuralCameraRecorder(readPose: () => unknown, save: (pose: NeuralCameraPose) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined, deadline: ReturnType<typeof setTimeout> | undefined;
  const flush = () => { clearTimeout(timer); clearTimeout(deadline); timer = undefined; deadline = undefined; const pose = readPose(); if (validNeuralCameraPose(pose)) save(pose); };
  // Damping or a slow renderer can keep emitting changes past the trailing
  // debounce. Save one small pose at most every two seconds during motion.
  return { changed() { clearTimeout(timer); timer = setTimeout(flush, 400); if (!deadline) deadline = setTimeout(flush, 2000); }, flush };
}
