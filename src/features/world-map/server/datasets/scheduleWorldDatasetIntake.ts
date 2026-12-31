import { scheduleQuietMaintenance } from '../../../../platform/memory/server/quietMaintenance';
import { backgroundEnergy } from '../../../../server/power/backgroundEnergy';
import { createOperatorPresence, followShellPresence } from '../../../../server/power/operatorPresence';
import type { WorldDatasetIntake } from './worldDatasetIntake';

const QUIET_MS = 10 * 60_000;

/** Runs World Map dataset intake (worldDatasetIntake.ts) at quiet moments in the desktop app: first about six minutes
 * after start (after the start-up checkpoint and the first storage maintenance), at most five minutes per run, again
 * soon while work remains and every six hours otherwise (the publisher recheck intervals decide whether anything is
 * fetched). Off outside the desktop app unless GODS_EYE_WORLD_DATASETS=on; GODS_EYE_WORLD_DATASETS=off turns it off.
 * The operator can also turn intake off from the datasets route; that stops new downloads.
 *
 * 20 Dec 2026 (owner: "world map is super slow to load and laggy"): half a minute without a request counted as quiet. On
 * the operator's Mac 25 minutes of place names were written while the app was in use: 67 pauses and a 35 s checkpoint.
 * Intake now works while nobody is at the computer, or after ten minutes without use, and stops as soon as the person is
 * back; a run goes on where it stopped. */
export function scheduleWorldDatasetIntake(intake: () => WorldDatasetIntake, lastActivityAt: () => number) {
  const setting = process.env.GODS_EYE_WORLD_DATASETS;
  if (setting === 'off' || (!process.env.GODS_EYE_DESKTOP_TOKEN && setting !== 'on')) return null;
  const presence = createOperatorPresence();
  followShellPresence(presence, process as NodeJS.EventEmitter);
  return scheduleQuietMaintenance({
    firstDelayMs: 6 * 60_000, quietMs: QUIET_MS, latestMs: Number.POSITIVE_INFINITY, intervalMs: 6 * 60 * 60_000, soonMs: 2 * 60_000,
    lastActivityAt: () => presence.isAway() ? 0 : lastActivityAt(),
    stopWhen: startedAt => !presence.isAway() && lastActivityAt() > startedAt,
    allowed: () => backgroundEnergy() === 'normal',
    run: signal => intake().run(AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)])),
    moreWork: result => result.moreWork,
    onSettled: outcome => {
      if (!process.env.GODS_EYE_DESKTOP_TOKEN) return;
      const results = outcome.result?.results as Record<string, { files?: string; memory?: { status?: string } }> | undefined;
      console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'world-dataset-run', ranMs: outcome.ranMs, reason: outcome.reason, moreWork: outcome.result?.moreWork ?? null,
        ...(outcome.error ? { failed: String((outcome.error as Error)?.message || outcome.error).slice(0, 200) } : {}),
        datasets: results ? Object.fromEntries(Object.entries(results).map(([id, value]) => [id, `${value.files || ''}${value.memory?.status ? '/' + value.memory.status : ''}`])) : null }));
    },
  });
}
