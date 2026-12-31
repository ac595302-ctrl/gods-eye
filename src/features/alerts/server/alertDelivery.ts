import { safeExternalFetch } from '../../../platform/network/server/safeExternalFetch';
import { ALERT_TIER_LABEL, ALERT_TIER_RANK } from '../shared/alertRanking';
import type { Alert, AlertChannel, AlertDelivery, WebhookFormat } from '../shared/alertTypes';
import type { AlertEngine, AlertEvent } from './alertEngine';
import { datasetAlertLines, datasetChannelRefusal } from '../shared/datasetAlertText';
import { isSituationAlert, localAlertRefusal, requireShareableAlert } from '../shared/alertTypes';

/** Alert delivery (7 Dec 2026). When an alert is created, or rises to a tier a target asks for, each target the rule
 * names receives it once:
 * - a webhook (Discord, Slack, Telegram, ntfy for phone push, or plain JSON) is sent by the server at once: the operator
 *   set that address up for this purpose. HTTPS only, public addresses only, no redirects, eight seconds, at most 30
 *   messages an hour per target. The message holds the headline, the reasons and up to three report links; nothing
 *   private.
 * - the daily digest records the alert for today's digest (local; nothing leaves the app).
 * - an email draft, an agent (Intel Search, Codex, OpenCode) or Grok is prepared for one click, because it acts as the
 *   operator: the email goes to the Approvals inbox as a Gmail draft; an agent or Grok opens with the brief in its message
 *   box. Nothing is sent or run without that click.
 * Each outcome is kept with the alert and in its history. A failed webhook can be sent again from the alert. */
const WINDOW_MS = 3_600_000, PER_HOUR = 30, TIMEOUT_MS = 8000;

export function alertMessage(alert: Alert, limit = 1800): string {
  requireShareableAlert(alert);
  const lines = [`${ALERT_TIER_LABEL[alert.tier].toUpperCase()} · ${alert.title}`];
  const why = alert.signals.slice(0, 3).map(signal => signal.text);
  if (why.length) lines.push(`Why: ${why.join(' ')}`);
  if (alert.dataset) {
    // A data rule: the dataset, version and rows, read by God's Eye; no score.
    lines.push(...datasetAlertLines(alert, 5), `Data rule: ${alert.ruleName}`);
  } else {
    for (const source of alert.sources.slice(0, 3)) lines.push(`${source.publisher}: ${source.url}`);
    if (alert.sourceCount > 3) lines.push(`${alert.sourceCount - 3} more reports in God's Eye.`);
    lines.push(`Alert rule: ${alert.ruleName || 'Developing story'} · score ${alert.score}/100 (fixed rules, not a probability)`);
  }
  let text = '';
  for (const line of lines) { if ((text + line).length + 1 > limit) break; text += (text ? '\n' : '') + line; }
  return text;
}

export function webhookRequest(format: WebhookFormat, url: string, alert: Alert, chatId?: string): { url: string; init: RequestInit } {
  const text = alertMessage(alert, format === 'discord' ? 1900 : 3500);
  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (format === 'discord') return { url, init: json({ content: text, allowed_mentions: { parse: [] } }) };
  if (format === 'slack') return { url, init: json({ text, unfurl_links: false }) };
  if (format === 'telegram') return { url, init: json({ chat_id: chatId, text, disable_web_page_preview: true }) };
  if (format === 'ntfy') return { url, init: { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: `${ALERT_TIER_LABEL[alert.tier]}: ${alert.title}`.replace(/[^\x20-\x7e]/g, ' ').slice(0, 200), Priority: alert.tier === 'interrupt' ? '4' : '3', Tags: 'rotating_light', ...(alert.sources[0]?.url ? { Click: alert.sources[0].url } : {}) }, body: text } };
  return { url, init: json({ schema: 'gods-eye.alert.v1', alert: { id: alert.id, tier: alert.tier, score: alert.score, title: alert.title, why: alert.signals.map(signal => signal.text), ruleName: alert.ruleName, createdAt: alert.createdAt, updatedAt: alert.updatedAt, sources: alert.sources.slice(0, 12).map(source => ({ title: source.title, publisher: source.publisher, url: source.url, publishedAt: source.publishedAt })),
    ...(alert.dataset ? { dataset: { name: alert.dataset.name, revision: alert.dataset.revision, column: alert.dataset.column?.name ?? null, unit: alert.dataset.column?.unit ?? null, event: alert.dataset.event ?? null, detail: alert.dataset.detail ?? null, rows: alert.dataset.rows.slice(0, 12) } } : {}) } }) };
}

export function createAlertDelivery(deps: { engine: AlertEngine; fetch?: typeof safeExternalFetch; now?: () => number }) {
  const now = deps.now || Date.now;
  const fetcher = deps.fetch || safeExternalFetch;
  const sentAt = new Map<string, number[]>();
  const at = () => new Date(now()).toISOString();

  async function sendWebhook(alert: Alert, channel: AlertChannel): Promise<AlertDelivery> {
    const recent = (sentAt.get(channel.id) || []).filter(time => now() - time < WINDOW_MS);
    if (recent.length >= PER_HOUR) return { channelId: channel.id, kind: 'webhook', at: at(), outcome: 'failed', detail: `held back: ${PER_HOUR} messages in the last hour` };
    const secret = deps.engine.channelSecret(channel.id);
    if (!secret?.url || !channel.format) return { channelId: channel.id, kind: 'webhook', at: at(), outcome: 'failed', detail: 'the address could not be opened; add the target again' };
    recent.push(now()); sentAt.set(channel.id, recent);
    try {
      const request = webhookRequest(channel.format, secret.url, alert, secret.chatId);
      const { response } = await fetcher(request.url, { ...request.init, redirect: 'manual' } as any, { timeoutMs: TIMEOUT_MS, maxRedirects: 0, priority: 'background' } as any);
      try { await response.body?.cancel(); } catch { /* not needed */ }
      return response.ok ? { channelId: channel.id, kind: 'webhook', at: at(), outcome: 'sent', detail: `HTTP ${response.status}` } : { channelId: channel.id, kind: 'webhook', at: at(), outcome: 'failed', detail: `HTTP ${response.status}` };
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      return { channelId: channel.id, kind: 'webhook', at: at(), outcome: 'failed', detail: /abort|timeout/i.test(message) ? 'no answer within eight seconds' : 'the connection failed' };
    }
  }

  /** Delivers one alert to one target now. A webhook is sent; the digest records it; the rest are queued for one click. */
  async function deliver(alertId: string, channelId: string, actor: 'system' | 'operator' = 'system'): Promise<Alert | null> {
    const alert = deps.engine.alert(alertId), channel = deps.engine.channel(channelId);
    if (!alert || !channel) return null;
    const refused = localAlertRefusal(alert) || datasetChannelRefusal(alert.dataset?.sensitivity, channel.kind);
    if (refused) return deps.engine.recordDelivery(alertId, { channelId, kind: channel.kind, at: at(), outcome: 'failed', detail: refused }, actor);
    const delivery: AlertDelivery = channel.kind === 'webhook' ? await sendWebhook(alert, channel)
      : channel.kind === 'report' ? { channelId, kind: 'report', at: at(), outcome: 'done', detail: `in the digest for ${at().slice(0, 10)}` }
      : { channelId, kind: channel.kind, at: at(), outcome: 'queued', detail: 'ready for one click' };
    return deps.engine.recordDelivery(alertId, delivery, actor);
  }

  // Sent once per target and alert, when the alert is at or above the target's tier. One story is one alert that several
  // triggers can join (a rule, the developing-story rule): each trigger's targets receive it once, whichever came first.
  const sending = new Set<string>();
  const onEvent = (event: AlertEvent) => {
    // A later report of a handled or snoozed alert sends nothing; a new or raised alert reopens itself first.
    if (event.alert.desk) return;
    if (event.alert.state === 'dismissed' || (event.type === 'updated' && event.alert.state !== 'open')) return;
    const local = isSituationAlert(event.alert);
    if (local && (!event.webhook || event.rule?.situation)) return;
    for (const ref of event.sendTo) {
      const outgoing = local ? event.webhook! : event.alert;
      if (ALERT_TIER_RANK[outgoing.tier] < ALERT_TIER_RANK[ref.minTier]) continue;
      const channel = deps.engine.channel(ref.channelId);
      if (!channel || (local && channel.kind !== 'webhook')) continue;
      const key = `${event.alert.id}:${ref.channelId}`;
      if (sending.has(key) || event.alert.deliveries.some(item => item.channelId === ref.channelId)) continue;
      sending.add(key);
      const delivery = local ? sendWebhook(outgoing, channel).then(result => deps.engine.recordDelivery(event.alert.id, result, 'system'))
        : deliver(event.alert.id, ref.channelId);
      void delivery.catch(() => undefined).finally(() => sending.delete(key));
    }
  };
  const stop = deps.engine.onEvent(onEvent);
  return { deliver, sendTest: sendWebhook, stop };
}
