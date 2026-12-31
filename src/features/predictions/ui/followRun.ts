import { notify } from '../../../platform/notifications/notify';
import { trackRunningWork, type WorkEnd } from '../../../platform/sessions/runningWork';
import { predictionsClient, type Job } from './client';
import { noteRun } from './runs';

/** A run is the server's and goes on when its page closes (22 Dec 2026). This follows it from this app window until it ends,
 * so the sidebar shows it and a person who left is told, with the prediction one press away. One light read every
 * EVERY_MS while a run goes on; nothing before or after it. */
const EVERY_MS = 6_000, MISSES = 5;
const followed = new Set<string>();

export function runEnd(job: Job): WorkEnd | null {
  const question = job.question?.text;
  if (job.status === 'failed') return { title: 'A prediction did not finish', message: question || job.error, failed: true };
  if (job.status !== 'finished') return null; // Stopped by the person.
  return job.result?.status === 'committed' && job.result.predictionId
    ? { title: 'Your prediction is ready', message: question, data: { predictionId: job.result.predictionId } }
    : { title: 'A run ended without a prediction', message: job.result?.reason || question, failed: true };
}
export function followRun(job: Job) {
  if (job.status !== 'running' || followed.has(job.jobId)) return;
  followed.add(job.jobId);
  const key = `prediction:${job.jobId}`, end = (value: WorkEnd | null) => { followed.delete(job.jobId); trackRunningWork(key, false, undefined, value); };
  trackRunningWork(key, true, { label: 'Prediction run', feature: 'predictions', life: 'server', host: { kind: 'app', feature: 'predictions' }, stop: () => void predictionsClient.cancel(job.jobId).catch(() => notify({ featureId: 'predictions', level: 'warning', title: 'The prediction run could not be stopped', message: 'It still runs. Open Predictions to stop it.' })) });
  let missed = 0;
  const read = async () => {
    try {
      const now = await predictionsClient.job(job.jobId);
      missed = 0; noteRun(now);
      if (now.status !== 'running') { end(runEnd(now)); return; }
    } catch { if (++missed >= MISSES) { end(null); return; } }
    setTimeout(() => void read(), EVERY_MS);
  };
  setTimeout(() => void read(), EVERY_MS);
}
