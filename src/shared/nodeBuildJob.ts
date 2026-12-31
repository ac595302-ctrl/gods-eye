/** A Neural Map Build that belongs to the app's server (src/features/neural-map/server/nodeBuildJobs.ts). The screen
 * that asked for it, and any later one, attaches to it. */
export type NodeBuildJobState = 'running' | 'done' | 'failed' | 'interrupted';

/** What a screen, and the question before Quit, may know about one job. */
export interface NodeBuildJob {
  id: string;
  /** The map tab that asked. */
  workspaceId: string;
  state: NodeBuildJobState;
  request: string;
  model: string;
  effort: string;
  startedAt: number;
  endedAt?: number;
  /** Source records it was given, and how many of them changed since (told when a screen attaches). */
  records: number;
  changedRecords?: number;
  /** Validated parts and points received so far. */
  parts: number;
  title?: string;
  error?: string;
  /** False when this computer could not store it (a full disk): it then lasts only while the app is open. */
  kept: boolean;
  /** An interrupted job can go on in the same model conversation; false: Continue starts it again. */
  sameConversation: boolean;
}

/** The part of a screen's own state that must survive a reload with the run (NodeStudio.tsx writes and reads it). */
export type NodeBuildScreen = Record<string, unknown>;
export const MAX_BUILD_SCREEN_BYTES = 4 * 1024 * 1024;

/** What a notification says when a Build ends out of sight. The prompt names it only when it is short enough to be shown
 * whole. */
export function buildEndNote(job: Pick<NodeBuildJob, 'state' | 'title' | 'request' | 'error'>) {
  const name = job.title || (job.request.length <= 160 ? job.request : ''), said = (text: string) => [name.replace(/[.\s]+$/, ''), text].filter(Boolean).join('. ');
  if (job.state === 'done') return { level: 'success' as const, title: 'Your Build is ready', message: said('It waits in its map.') };
  if (job.state === 'interrupted') return { level: 'warning' as const, title: 'A Build was interrupted', message: said('What it had received is kept. Open its map to continue it.') };
  return { level: 'warning' as const, title: 'A Build did not finish', message: job.error || name };
}

export const isNodeBuildJob = (value: unknown): value is NodeBuildJob => {
  const job = value as NodeBuildJob;
  return Boolean(job && typeof job.id === 'string' && typeof job.workspaceId === 'string' && ['running', 'done', 'failed', 'interrupted'].includes(job.state) && Number.isFinite(job.startedAt));
};
