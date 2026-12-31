import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Mail, RefreshCw } from 'lucide-react';
import {
  ExternalAppsClientError,
  type ExternalAppsClient,
  type GmailLabel,
  type GmailNewsletterItem,
  type GmailNewsletterSettings,
} from '../../external-apps/ui/client';
import { uniqueSocialPosts } from './socialPostIdentity';

export type NewsletterSettings = GmailNewsletterSettings;
export type NewsletterSummary = GmailNewsletterItem;
export type NewsletterClient = Pick<ExternalAppsClient,
  'gmailNewsletterSettings' | 'setGmailNewsletterSettings' | 'gmailNewsletters' | 'gmailLabels'> & Partial<Pick<ExternalAppsClient, 'gmailSearch'>>;

type Props = { client: NewsletterClient; onOpenExternalApps: () => void };

function messageFor(error: unknown): string {
  return error instanceof ExternalAppsClientError
    ? error.message
    : 'The newsletter request could not be completed. Please try again.';
}

function senderList(value: string): string[] {
  return [...new Set(value.split(/[\n,;]+/).map((part) => part.trim().toLowerCase()).filter(Boolean))];
}

function senderAddress(value: string): string {
  const match = value.match(/<([^<>]+@[^<>]+)>/);
  return (match?.[1] || value).trim().toLowerCase();
}

function displayDate(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
}

/** Gmail Social Feed lane. Account-scoped opt-in is separate from ordinary Gmail reads. */
export default function GlobalFeedNewsletters({ client, onOpenExternalApps }: Props) {
  const [settings, setSettings] = useState<NewsletterSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [managing, setManaging] = useState(false);
  const [senderInput, setSenderInput] = useState('');
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [labelsLoading, setLabelsLoading] = useState(false);
  const [senderCandidates, setSenderCandidates] = useState<string[]>([]);
  const [sendersLoading, setSendersLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<NewsletterSummary[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const activeRead = useRef<AbortController | null>(null);

  const reloadSettings = async () => {
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    const id = ++requestId.current;
    setSettingsLoading(true);
    setError('');
    try {
      const next = await client.gmailNewsletterSettings(controller.signal);
      if (controller.signal.aborted || id !== requestId.current) return;
      setSettings(next);
    } catch (reason) {
      if (controller.signal.aborted || id !== requestId.current) return;
      setSettings(null);
      setError(messageFor(reason));
    } finally {
      if (!controller.signal.aborted && id === requestId.current) setSettingsLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    activeRead.current = controller;
    const id = ++requestId.current;
    void client.gmailNewsletterSettings(controller.signal)
      .then((next) => { if (!controller.signal.aborted && id === requestId.current) setSettings(next); })
      .catch((reason) => { if (!controller.signal.aborted && id === requestId.current) setError(messageFor(reason)); })
      .finally(() => { if (!controller.signal.aborted && id === requestId.current) setSettingsLoading(false); });
    return () => { requestId.current += 1; controller.abort(); activeRead.current?.abort(); };
  }, [client]);

  useEffect(() => {
    // Summaries are intentionally ephemeral. A provider account can change in
    // another app window while this pane stays mounted.
    const clearOnBlur = () => setItems([]);
    window.addEventListener('blur', clearOnBlur);
    return () => window.removeEventListener('blur', clearOnBlur);
  }, []);

  const openManage = async () => {
    if (!settings || managing) return;
    setManaging(true);
    setSenderInput(settings.senders.join('\n'));
    setSelectedLabels(settings.labelIds);
    setError('');
    const controller = new AbortController();
    activeRead.current?.abort();
    activeRead.current = controller;
    const id = ++requestId.current;
    setLabelsLoading(true);
    try {
      const next = await client.gmailLabels(controller.signal);
      if (controller.signal.aborted || id !== requestId.current) return;
      setLabels(next.filter((label) => label.type === 'user'));
    } catch (reason) {
      if (controller.signal.aborted || id !== requestId.current) return;
      setLabels([]);
      setError(`Labels could not be loaded; you can still choose exact senders. ${messageFor(reason)}`);
    } finally {
      if (!controller.signal.aborted && id === requestId.current) setLabelsLoading(false);
    }
  };

  const findSenders = async () => {
    if (!client.gmailSearch || sendersLoading) return;
    const controller = new AbortController();
    activeRead.current?.abort();
    activeRead.current = controller;
    setSendersLoading(true);
    try {
      const result = await client.gmailSearch({ limit: 50, query: '{category:updates category:promotions}' }, controller.signal);
      if (controller.signal.aborted) return;
      setSenderCandidates([...new Set(result.messages.map(message => senderAddress(message.from || '')).filter(sender => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)))].slice(0, 20));
    } catch (reason) {
      if (!controller.signal.aborted) setError(`Could not suggest senders. Gmail reads may need to be enabled in External Apps. ${messageFor(reason)}`);
    } finally {
      if (!controller.signal.aborted) setSendersLoading(false);
    }
  };

  const save = async (enabled: boolean) => {
    if (!settings || saving) return;
    const senders = enabled ? senderList(senderInput) : [];
    const labelIds = enabled ? selectedLabels : [];
    if (enabled && senders.length === 0 && labelIds.length === 0) {
      setError('Choose at least one exact sender or user-created Gmail label.');
      return;
    }
    if (labelIds.length > 8) {
      setError('Choose up to eight user-created Gmail labels.');
      return;
    }
    if (senders.length > 8 || senders.some((sender) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender))) {
      setError('Enter up to eight valid, exact sender addresses.');
      return;
    }
    if (enabled && Math.max(1, senders.length) * Math.max(1, labelIds.length) > 8) {
      setError('Choose at most eight sender-and-label combinations.');
      return;
    }
    activeRead.current?.abort();
    const id = ++requestId.current;
    setItems([]);
    setSaving(true);
    setError('');
    try {
      const next = await client.setGmailNewsletterSettings({ enabled, senders, labelIds });
      if (id !== requestId.current) return;
      setSettings(next);
      setManaging(false);
      setLabels([]);
      setSenderInput('');
    } catch (reason) {
      if (id !== requestId.current) return;
      // The server is authoritative after any uncertain settings response.
      setSettings(null);
      setError(messageFor(reason));
    } finally {
      if (id === requestId.current) setSaving(false);
    }
  };

  const load = async () => {
    if (!settings?.enabled || itemsLoading || saving) return;
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    const id = ++requestId.current;
    setItems([]);
    setItemsLoading(true);
    setError('');
    try {
      const result = await client.gmailNewsletters({ limit: 20 }, controller.signal);
      if (controller.signal.aborted || id !== requestId.current) return;
      setItems(uniqueSocialPosts(result.items, 20));
    } catch (reason) {
      if (controller.signal.aborted || id !== requestId.current) return;
      if (reason instanceof ExternalAppsClientError
        && ['newsletter_opt_in_required', 'not_connected', 'capability_disabled'].includes(reason.code)) {
        setSettings(null);
      }
      setError(messageFor(reason));
    } finally {
      if (!controller.signal.aborted && id === requestId.current) setItemsLoading(false);
    }
  };

  const approvedScope = settings?.enabled ? `${settings.accountEmail}:${settings.senders.join(',')}:${settings.labelIds.join(',')}` : '';
  useEffect(() => {
    if (approvedScope && !managing) void load();
    // An approved scope is loaded once when it becomes active; refresh remains manual.
  }, [approvedScope, managing]);

  return <section className="ge-card p-5" aria-label="Gmail newsletters">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="flex items-center gap-2 font-semibold text-(--ge-ink)"><Mail className="h-4 w-4 text-(--ge-accent)" aria-hidden="true" /> Gmail newsletters</h3>
        <p className="mt-1 max-w-2xl text-xs leading-5 text-(--ge-ink-3)">Off by default. Choose senders once; approved newsletter subjects load when you open this view. Bodies, snippets and attachments are never displayed.</p>
        {settings?.accountEmail && <p className="mt-2 text-xs text-(--ge-ink-2)">Account: {settings.accountEmail}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {settings?.enabled && <button type="button" onClick={() => void save(false)} disabled={saving}
          className="ge-btn ge-btn-small">Opt out</button>}
        <button type="button" onClick={() => void openManage()} disabled={!settings || managing || saving}
          className="ge-btn ge-btn-small">{settings?.enabled ? 'Edit scope' : 'Choose newsletters'}</button>
      </div>
    </div>

    {settingsLoading && <p className="mt-4 text-xs text-(--ge-ink-3)" role="status">Checking newsletter opt-in…</p>}
    {!settingsLoading && !settings && <div className="mt-4 flex flex-wrap items-center gap-3">
      <p className="text-xs text-(--ge-ink-3)">Newsletter settings are unavailable. Connect Gmail in External Apps, then retry.</p>
      <button type="button" onClick={() => void reloadSettings()} className="text-xs font-semibold text-(--ge-accent) hover:underline">Retry settings</button>
    </div>}
    {settings?.enabled && !managing && <div className="mt-4 border-t border-(--ge-hair) pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-(--ge-ink-3)">Approved scope: {settings.senders.length} sender{settings.senders.length === 1 ? '' : 's'} · {settings.labelIds.length} label{settings.labelIds.length === 1 ? '' : 's'}. Messages load only when requested.</p>
        <button type="button" onClick={() => void load()} disabled={itemsLoading || saving}
          className="ge-btn ge-btn-small"><RefreshCw className="h-4 w-4" aria-hidden="true" /> {itemsLoading ? 'Loading…' : 'Load newsletters'}</button>
      </div>
      {items.length > 0 && <div className="mt-4 grid gap-3 sm:grid-cols-2">{items.map((item) => <article key={item.id} className="min-w-0 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-4">
        <div className="flex items-center justify-between gap-2 text-xs text-(--ge-ink-3)"><span className="break-words text-(--ge-accent)">{item.from}</span><time dateTime={item.receivedAt}>{displayDate(item.receivedAt)}</time></div>
        <h4 className="mt-2 break-words text-sm font-semibold text-(--ge-ink)">{item.subject || '(no subject)'}</h4>
        <button type="button" onClick={onOpenExternalApps} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-(--ge-accent) hover:underline">Open Gmail in External Apps <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /></button>
      </article>)}</div>}
      {!itemsLoading && items.length === 0 && <p className="mt-4 text-xs text-(--ge-ink-3)">No summaries loaded.</p>}
    </div>}

    {managing && <div className="mt-4 space-y-4 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-4" role="group" aria-label="Choose Gmail newsletter scope">
      <p className="text-xs leading-5 text-(--ge-ink-2)">Choose up to eight exact sender addresses or eight of your own Gmail labels. If you choose both, a message must match a sender and a label. Up to eight combinations are allowed. Only matching subjects, senders and dates appear after you press Load newsletters.</p>
      <label className="block text-xs font-semibold text-(--ge-ink-2)">Exact sender addresses
        <textarea value={senderInput} onChange={(event) => setSenderInput(event.target.value)} rows={3} maxLength={800}
          placeholder="newsletter@example.com" className="mt-2 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) p-3 text-xs font-normal text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3)" />
      </label>
      {client.gmailSearch && <div><button type="button" onClick={() => void findSenders()} disabled={sendersLoading} className="text-xs font-semibold text-(--ge-accent) hover:underline disabled:opacity-50">{sendersLoading ? 'Finding recent senders…' : 'Suggest from recent Updates & Promotions'}</button>{senderCandidates.length > 0 && <div className="mt-2 flex flex-wrap gap-2" aria-label="Suggested newsletter senders">{senderCandidates.map(sender => <button key={sender} type="button" onClick={() => setSenderInput(value => [...new Set([...senderList(value), sender])].slice(0, 8).join('\n'))} className="ge-btn ge-btn-small">+ {sender}</button>)}</div>}</div>}
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-(--ge-ink-2)">User-created Gmail labels</legend>
        {labelsLoading && <LoadingSkeleton label="Loading labels" shape="lines" count={3} />}
        {!labelsLoading && labels.length === 0 && <p className="text-xs text-(--ge-ink-3)">No user labels available. Exact senders can be used instead.</p>}
        {labels.map((label) => <label key={label.id} className="flex items-center gap-2 text-xs text-(--ge-ink-2)">
          <input type="checkbox" checked={selectedLabels.includes(label.id)} onChange={(event) => setSelectedLabels((current) => event.target.checked ? [...current, label.id] : current.filter((id) => id !== label.id))} />{label.name}
        </label>)}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void save(true)} disabled={saving}
          className="ge-btn ge-btn-small">{saving ? 'Saving…' : 'Enable newsletter summaries'}</button>
        <button type="button" onClick={() => { activeRead.current?.abort(); ++requestId.current; setManaging(false); setLabels([]); setLabelsLoading(false); setError(''); }} disabled={saving}
          className="ge-btn ge-btn-small">Cancel</button>
      </div>
    </div>}
    {error && <p className="mt-4 rounded-lg border border-amber-200/20 bg-amber-200/5 p-3 text-xs text-amber-100" role="alert">{error}</p>}
  </section>;
}
