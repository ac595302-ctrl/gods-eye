import { noJson } from '../../../shared/noJson';
import type { Article } from '../../../store/useNewsStore';
import type { AlertStoryLink } from '../shared/alertTypes';

/** The two reads that Coverage Lens makes of the alerts, apart from the Alerts window's client so that the Feed loads
 * neither its actions nor its hand-offs. */
async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal });
  const body = await response.json().catch(noJson) as T & { error?: string };
  if (!response.ok) throw Error(typeof body.error === 'string' && body.error.length < 300 ? body.error : 'The reports of this alert could not be read.');
  return body;
}
/** The reports of the alert's story, as the Feed's articles. */
export const readAlertStory = (alertId: string, signal?: AbortSignal) => read<{ alertId: string; title: string; articles: Article[] }>(`/api/alerts/item/${encodeURIComponent(alertId)}/coverage`, signal);
/** The alerts that stand on news reports, with those reports. */
export const readStoryAlerts = (signal?: AbortSignal) => read<{ alerts: AlertStoryLink[] }>('/api/alerts/stories', signal);
