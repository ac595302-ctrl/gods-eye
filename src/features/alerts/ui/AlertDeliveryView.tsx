import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CHANNEL_DELIVERY, WEBHOOK_FORMATS, WEBHOOK_FORMAT_LABEL, type AlertChannel, type AlertSettings, type WebhookFormat } from '../shared/alertTypes';
import { alertsApi } from '../runtime/alertsClient';
import { systemNotificationPermission, testSystemNotification } from '../../../platform/notifications/notify';
import { useNotificationStore } from '../../../store/useNotificationStore';

/** Delivery targets (7 Dec 2026): where alerts can go, how each one is delivered, and the system notification switch.
 * Webhook addresses are sealed on this computer and shown by host only; a test sends one plain test message. */
const KIND_WORDS: Record<AlertChannel['kind'], string> = { webhook: 'Webhook', email: 'Email draft', agent: 'Agent', grok: 'Website', report: 'Built in' };
const BUILT_IN_HELP: Record<string, string> = {
  digest: 'Each alert sent here is listed in today\'s digest (Alerts, Inbox). Nothing leaves this computer. Copy it, draft a report from it or save it as a Word file.',
  'intel-search': 'Opens Intel Search with the alert\'s reports and reasons in its message box. You press Send.',
  codex: 'Opens Codex in External Apps with the alert\'s brief in its message box. You press Send.',
  opencode: 'Opens OpenCode in External Apps with the alert\'s brief in its message box. You press Send.',
  grok: 'Opens Grok in your browser with a short question and copies the whole brief to paste. Grok is a website here, not a connected account; nothing is posted.',
};
const FORMAT_HELP: Record<WebhookFormat, string> = {
  discord: 'In Discord: channel settings, Integrations, Webhooks, New Webhook, Copy Webhook URL. Mentions are switched off in every message.',
  slack: 'In Slack: an incoming webhook for one channel (Slack apps, Incoming Webhooks).',
  telegram: 'A bot\'s sendMessage address (https://api.telegram.org/bot<token>/sendMessage) and the chat ID it posts to.',
  ntfy: 'A push to your phone: an ntfy topic address, for example https://ntfy.sh/<your-topic>. Use a long, private topic name.',
  json: 'Any HTTPS endpoint that accepts JSON: the alert\'s tier, score, reasons and report links (schema gods-eye.alert.v1).',
};

export function DeliveryRail({ channels, selected, onSelect }: { channels: AlertChannel[]; selected: string; onSelect(id: string): void }) {
  return <>
    <button type="button" className="alerts-item" aria-current={selected === 'notifications'} onClick={() => onSelect('notifications')}>
      <strong>Notifications</strong><small>In the app and in the system's notification centre</small></button>
    {channels.map(channel => <button key={channel.id} type="button" className="alerts-item" aria-current={selected === channel.id} onClick={() => onSelect(channel.id)}>
      <strong>{channel.label}</strong><small>{KIND_WORDS[channel.kind]}{channel.format ? ` · ${WEBHOOK_FORMAT_LABEL[channel.format]}` : ''} · {CHANNEL_DELIVERY[channel.kind] === 'automatic' ? 'automatic' : 'one click'}</small></button>)}
    <button type="button" className="ge-btn ge-btn-small alerts-add" onClick={() => onSelect('new')}><Plus />Add a target</button>
  </>;
}

export function NotificationSettings({ settings }: { settings: AlertSettings }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const preferences = useNotificationStore(state => state.preferences);
  const permission = systemNotificationPermission();
  const test = async () => {
    setBusy(true); setNote(null);
    try { setNote(await testSystemNotification()); } catch (error) { setNote(error instanceof Error ? error.message : 'The test notification failed.'); }
    finally { setBusy(false); }
  };
  const toggle = async (systemNotifications: boolean) => {
    setBusy(true); setNote(null);
    try { await alertsApi.putSettings({ systemNotifications }); setNote(systemNotifications ? 'On. Alerts that a rule asks to tell you about show in the notification centre while God\'s Eye is not in front.' : 'Off. Alerts still show inside the app.'); }
    catch (error) { setNote(error instanceof Error ? error.message : 'The setting could not be saved.'); }
    finally { setBusy(false); }
  };
  return <section className="alerts-editor ge-card" aria-label="Notifications">
    <header className="alerts-section-head"><h2>Notifications</h2><p>Each rule says whether it interrupts you, also tells you about smaller ones, or only lists them. Log entries never notify.</p></header>
    <label className="alerts-switch"><input type="checkbox" checked={settings.systemNotifications} disabled={busy} onChange={event => void toggle(event.target.checked)} />Also show them in the system's notification centre when God's Eye is not in front</label>
    <p className="alerts-note">Clicking a system notification brings God's Eye forward at that alert. In-app notifications follow Settings, Notifications, Alerts.</p>
    <p className="alerts-note">{permission === 'desktop' ? 'System notification permission is managed in macOS System Settings.' : permission === 'granted' ? 'This browser allows notifications.' : permission === 'denied' ? "This browser's notification permission is blocked." : permission === 'default' ? 'This browser has not granted notification permission yet.' : 'System notifications are unavailable here.'}{!preferences.enabled || !preferences.featureToggles['news-alerts'] ? ' Alerts are muted in global notifications settings.' : ''}</p>
    <button type="button" className="ge-btn ge-btn-small" disabled={busy || permission === 'unsupported'} onClick={() => void test()}>{permission === 'default' ? 'Allow and test notifications' : 'Test system notification'}</button>
    {note && <p className="alerts-status" role="status">{note}</p>}
    <section className="alerts-editor-part" aria-label="Agents and other tools">
      <h3>Agents and other tools</h3>
      <p className="alerts-muted">Intel Search, Codex and OpenCode are built in. Other agents, such as Claude Code, read the same ranked alerts through the God's Eye connector (External Apps, Agent access): it returns each alert's tier, score, reasons and decisions, and it checks citations. An agent can propose a rule or decisions on alerts; nothing changes until you approve in the Approvals inbox, and each decision is kept as the agent's.</p>
    </section>
  </section>;
}

export function ChannelDetail({ channel, onRemoved }: { channel: AlertChannel; onRemoved(): void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setNote(null); setConfirm(false); }, [channel.id]);
  const run = async (work: () => Promise<string>) => {
    setBusy(true); setNote(null);
    try { setNote({ kind: 'ok', text: await work() }); } catch (error) { setNote({ kind: 'error', text: error instanceof Error ? error.message : 'That did not work.' }); } finally { setBusy(false); }
  };
  return <section className="alerts-editor ge-card" aria-label={channel.label}>
    <header className="alerts-section-head"><h2>{channel.label}</h2><p>{KIND_WORDS[channel.kind]}{channel.format ? ` · ${WEBHOOK_FORMAT_LABEL[channel.format]}` : ''} · {CHANNEL_DELIVERY[channel.kind] === 'automatic' ? 'automatic: delivered when an alert reaches the tier a rule asks for' : 'prepared for one click from each alert'}</p></header>
    {channel.builtIn ? <p className="alerts-muted">{BUILT_IN_HELP[channel.id]}</p> : null}
    {channel.kind === 'webhook' && <p className="alerts-muted">Sends to {channel.host}. The full address is sealed on this computer and never shown again. At most 30 messages an hour; each holds the headline, the reasons and up to three report links.</p>}
    {channel.kind === 'email' && <p className="alerts-muted">A Gmail draft to {(channel.to || []).join(', ')}, proposed to the Approvals inbox. Nothing is sent until you approve it there.</p>}
    <div className="alerts-actions">
      {channel.kind === 'webhook' && <button type="button" className="ge-btn" disabled={busy} onClick={() => void run(async () => { const result = await alertsApi.testChannel(channel.id); return result.outcome === 'sent' ? 'A test message was sent.' : `The test failed: ${result.detail || 'no answer'}.`; })}>Send a test message</button>}
      {!channel.builtIn && !confirm && <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => setConfirm(true)}><Trash2 />Remove target</button>}
    </div>
    {confirm && <div className="alerts-confirm" role="group" aria-label="Confirm removing this target">
      <p>Remove “{channel.label}”? Rules stop sending to it; past deliveries stay in each alert's history.</p>
      <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => void run(async () => { await alertsApi.removeChannel(channel.id); onRemoved(); return 'Target removed.'; })}>Remove</button>
      <button type="button" className="ge-btn" onClick={() => setConfirm(false)}>Cancel</button>
    </div>}
    {note && <p className={note.kind === 'error' ? 'alerts-error' : 'alerts-status'} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
  </section>;
}

export function AddChannel({ onAdded }: { onAdded(channel: AlertChannel): void }) {
  const [kind, setKind] = useState<'webhook' | 'email'>('webhook');
  const [format, setFormat] = useState<WebhookFormat>('discord');
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [chatId, setChatId] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addresses = to.split(/[,\s]+/).map(item => item.trim()).filter(Boolean);
  const valid = label.trim() && (kind === 'webhook' ? /^https:\/\//i.test(url.trim()) && (format !== 'telegram' || chatId.trim()) : addresses.length > 0 && addresses.length <= 5);
  const add = async () => {
    setBusy(true); setError(null);
    try {
      const result = await alertsApi.addChannel(kind === 'webhook' ? { kind, label: label.trim(), format, url: url.trim(), ...(format === 'telegram' ? { chatId: chatId.trim() } : {}) } : { kind, label: label.trim(), to: addresses });
      setUrl(''); setLabel(''); setTo(''); setChatId('');
      onAdded(result.channel);
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'The target could not be added.'); }
    finally { setBusy(false); }
  };
  return <section className="alerts-editor ge-card" aria-label="Add a target">
    <header className="alerts-section-head"><h2>Add a target</h2><p>A webhook receives alerts at once; an email target prepares a Gmail draft for one click.</p></header>
    <div className="alerts-pills" role="radiogroup" aria-label="Kind of target">
      <label><input type="radio" name="alerts-channel-kind" checked={kind === 'webhook'} onChange={() => setKind('webhook')} />Webhook</label>
      <label><input type="radio" name="alerts-channel-kind" checked={kind === 'email'} onChange={() => setKind('email')} />Email draft</label>
    </div>
    <label className="alerts-field"><span className="alerts-field-head"><span>Name</span><small>For example, Ops room</small></span><input value={label} maxLength={60} onChange={event => setLabel(event.target.value)} /></label>
    {kind === 'webhook' ? <>
      <label className="alerts-field"><span className="alerts-field-head"><span>Service</span></span>
        <select value={format} onChange={event => setFormat(event.target.value as WebhookFormat)}>{WEBHOOK_FORMATS.map(item => <option key={item} value={item}>{WEBHOOK_FORMAT_LABEL[item]}</option>)}</select></label>
      <p className="alerts-note">{FORMAT_HELP[format]}</p>
      <label className="alerts-field"><span className="alerts-field-head"><span>Address</span><small>HTTPS only; sealed on this computer</small></span><input value={url} maxLength={2000} autoComplete="off" spellCheck={false} placeholder="https://" onChange={event => setUrl(event.target.value)} /></label>
      {format === 'telegram' && <label className="alerts-field"><span className="alerts-field-head"><span>Chat ID</span></span><input value={chatId} maxLength={64} autoComplete="off" spellCheck={false} onChange={event => setChatId(event.target.value)} /></label>}
    </> : <label className="alerts-field"><span className="alerts-field-head"><span>Email addresses</span><small>Up to 5, separated by commas</small></span><input value={to} maxLength={1000} autoComplete="off" spellCheck={false} onChange={event => setTo(event.target.value)} /></label>}
    <div className="alerts-actions"><button type="button" className="ge-btn ge-btn-primary" disabled={busy || !valid} onClick={() => void add()}>Add target</button></div>
    {error && <p className="alerts-error" role="alert">{error}</p>}
  </section>;
}
