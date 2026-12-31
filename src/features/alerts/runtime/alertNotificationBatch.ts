import { ALERT_TIER_RANK } from '../shared/alertRanking';
import type { AlertEventMessage } from '../shared/alertTypes';

export type PendingAlertNotice = Pick<AlertEventMessage, 'id' | 'tier' | 'title' | 'why' | 'ruleName'>;
const KEY = 'gods-eye:alert-notices-v1', KEEP = 500;

/** Within each burst, the highest tier of each story wins. The same tier is told once across windows and reconnects. */
export function claimAlertNotices(events: readonly PendingAlertNotice[], storage?: Pick<Storage, 'getItem' | 'setItem'>): PendingAlertNotice[] {
  const pending = new Map<string, PendingAlertNotice>();
  for (const event of events) {
    const previous = pending.get(event.id);
    if (!previous || ALERT_TIER_RANK[event.tier] > ALERT_TIER_RANK[previous.tier]) pending.set(event.id, event);
  }
  let kept: Array<[string, number]> = [];
  try {
    const raw: unknown = JSON.parse(storage?.getItem(KEY) || '[]');
    if (Array.isArray(raw)) kept = raw.filter(item => Array.isArray(item) && typeof item[0] === 'string' && Number.isInteger(item[1])).slice(-KEEP);
  } catch { /* storage unavailable */ }
  const seen = new Map(kept), fresh: PendingAlertNotice[] = [];
  for (const event of pending.values()) {
    const rank = ALERT_TIER_RANK[event.tier];
    if ((seen.get(event.id) ?? -1) >= rank) continue;
    seen.delete(event.id); seen.set(event.id, rank);
    fresh.push(event);
  }
  try { storage?.setItem(KEY, JSON.stringify([...seen].slice(-KEEP))); } catch { /* in-app alert still arrives */ }
  return fresh.sort((a, b) => ALERT_TIER_RANK[b.tier] - ALERT_TIER_RANK[a.tier]);
}
