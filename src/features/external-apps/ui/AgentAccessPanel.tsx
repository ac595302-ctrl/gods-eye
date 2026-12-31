import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import AppFeatureSwitches from './AppFeatureSwitches';
import type { AgentKeySummary, ConnectorAgentGrant, ConnectorAgentGrantDeleteInput, ConnectorAgentGrantInput, ExternalAppsClient } from './client';

type AgentAccessClient = Pick<ExternalAppsClient,
  'listAgentKeys' | 'createAgentKey' | 'revokeAgentKey' | 'listAgentGrants' | 'putAgentGrant' | 'deleteAgentGrant'>;

type GrantCapability = {
  connectorId: string;
  capabilityId: string;
  title: string;
  description: string;
  requiresGmailLabels?: boolean;
  approvalGated?: boolean;
};

const GRANT_CAPABILITIES: GrantCapability[] = [
  {
    connectorId: 'gmail', capabilityId: 'gmail.read', title: 'Gmail message and thread reads',
    description: 'Read who wrote, when and about what, and the threads that it opens.', requiresGmailLabels: true,
  },
  {
    connectorId: 'gmail', capabilityId: 'gmail.labels', title: 'Gmail label listing',
    description: 'List only the labels included in this grant.', requiresGmailLabels: true,
  },
  {
    connectorId: 'gmail', capabilityId: 'gmail.send', title: 'Send Gmail messages',
    description: 'Every message waits for your approval.', approvalGated: true,
  },
  {
    connectorId: 'gmail', capabilityId: 'gmail.draft', title: 'Create Gmail drafts',
    description: 'Every message waits for your approval.', approvalGated: true,
  },
  {
    connectorId: 'x', capabilityId: 'x.read', title: 'X timeline, mentions, search, and post reads',
    description: 'Read public posts through the connected account.',
  },
  {
    connectorId: 'x', capabilityId: 'x.following', title: 'X following list',
    description: 'Read which accounts the connected account follows.',
  },  {
    connectorId: 'godseye', capabilityId: 'godseye.memory.read', title: 'Unified Memory reads',
    description: 'Search and read records a cloud model may read. Needs its switch on above.',
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.alerts.read', title: 'Ranked alerts',
    description: 'Read your alerts with their reasons and decisions. Needs its switch on above.',
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.alerts.write', title: 'Propose alert rules',
    description: 'Proposals wait for your approval before a rule exists. Needs its switch on above.', approvalGated: true,
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.alerts.decide', title: 'Propose decisions on alerts',
    description: 'Decisions wait for your approval and are kept as the agent\'s. Needs its switch on above.', approvalGated: true,
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.reports.write', title: 'Draft Report Studio reports',
    description: 'A draft is saved only after you approve it, cited to records an agent may read. Needs its switch on above.', approvalGated: true,
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.maps.write', title: 'Request World Map pictures',
    description: 'An approved request waits in World Map until you take or decline the picture. Needs its switch on above.', approvalGated: true,
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.market.read', title: 'Price candles',
    description: 'Read the prices that the Stock Desk chart shows. Needs its switch on above.',
  },
  {
    connectorId: 'godseye', capabilityId: 'godseye.citations.read', title: 'Citation checks',
    description: 'Link and quote verdicts, never source text. Needs its switch on above.',
  },
];

const SCOPE_PATTERN = /^agent:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const LABEL_ID_PATTERN = /^Label_[A-Za-z0-9_-]{1,123}$/;

function grantId(grant: Pick<ConnectorAgentGrant, 'connectorId' | 'capabilityId'>) {
  return `${grant.connectorId}:${grant.capabilityId}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function parseAllowedLabelIds(value: string): string[] | null {
  const labels = value.split(/[\n,]/).map((label) => label.trim()).filter(Boolean);
  const unique = [...new Set(labels)];
  if (unique.length === 0 || unique.length > 16 || unique.length !== labels.length
    || unique.some((label) => !LABEL_ID_PATTERN.test(label))) return null;
  return unique;
}

function labelsForGrant(grant: ConnectorAgentGrant | undefined) {
  const value = grant?.constraints.allowedLabelIds;
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value.join(', ') : '';
}

export default function AgentAccessPanel({ client }: { client: AgentAccessClient }) {
  const [keys, setKeys] = useState<AgentKeySummary[]>([]);
  const [keysLoading, setKeysLoading] = useState(true);
  const [keySaving, setKeySaving] = useState(false);
  const [keyRevoking, setKeyRevoking] = useState<string | null>(null);
  const [confirmRevokeKeyId, setConfirmRevokeKeyId] = useState<string | null>(null);
  const [newKeyScope, setNewKeyScope] = useState('');
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [oneTimeCredential, setOneTimeCredential] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const credentialInput = useRef<HTMLInputElement>(null);

  const [grantScope, setGrantScope] = useState('');
  const [loadedGrantScope, setLoadedGrantScope] = useState('');
  const [grants, setGrants] = useState<ConnectorAgentGrant[]>([]);
  const [grantsLoading, setGrantsLoading] = useState(false);
  const [grantSaving, setGrantSaving] = useState<string | null>(null);
  const [confirmRevokeGrantId, setConfirmRevokeGrantId] = useState<string | null>(null);
  const [allowedLabels, setAllowedLabels] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refreshKeys = async () => {
    setKeysLoading(true);
    try {
      setKeys(await client.listAgentKeys());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Agent keys could not be loaded.');
    } finally {
      setKeysLoading(false);
    }
  };

  useEffect(() => { void refreshKeys(); }, [client]);

  const loadGrants = async (targetScope = grantScope.trim()) => {
    if (!SCOPE_PATTERN.test(targetScope)) {
      setError('Enter a valid agent scope, for example agent:research.');
      return false;
    }
    setError('');
    setNotice('');
    setGrantsLoading(true);
    try {
      const loaded = await client.listAgentGrants(targetScope);
      setGrantScope(targetScope);
      setLoadedGrantScope(targetScope);
      setGrants(loaded);
      setAllowedLabels(Object.fromEntries(GRANT_CAPABILITIES
        .filter((capability) => capability.requiresGmailLabels)
        .map((capability) => {
          const found = loaded.find((grant) => grant.connectorId === capability.connectorId
            && grant.capabilityId === capability.capabilityId);
          return [capability.capabilityId, labelsForGrant(found)];
        })));
      return true;
    } catch (caught) {
      setLoadedGrantScope('');
      setGrants([]);
      setError(caught instanceof Error ? caught.message : 'Agent grants could not be loaded.');
      return false;
    } finally {
      setGrantsLoading(false);
    }
  };

  const createKey = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (oneTimeCredential) {
      setError('Close and clear the current one-time credential before creating another key.');
      return;
    }
    const scope = newKeyScope.trim();
    const label = newKeyLabel.trim();
    if (!SCOPE_PATTERN.test(scope)) {
      setError('Enter a valid agent scope, for example agent:research.');
      return;
    }
    if (!label || label.length > 80) {
      setError('Add a key label of 1–80 characters.');
      return;
    }
    setError('');
    setNotice('');
    setCopyMessage('');
    setKeySaving(true);
    try {
      const created = await client.createAgentKey({ grantScope: scope, label });
      setOneTimeCredential(created.credential);
      setNewKeyLabel('');
      setNotice('Key created. Copy the credential now; it cannot be retrieved again.');
      await refreshKeys();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The agent key could not be created.');
    } finally {
      setKeySaving(false);
    }
  };

  const revokeKey = async (keyId: string) => {
    setError('');
    setNotice('');
    setKeyRevoking(keyId);
    try {
      await client.revokeAgentKey(keyId);
      setConfirmRevokeKeyId(null);
      setNotice('Agent key revoked. Grants for its scope remain unchanged.');
      await refreshKeys();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The agent key could not be revoked.');
    } finally {
      setKeyRevoking(null);
    }
  };

  const saveGrant = async (capability: GrantCapability) => {
    const scope = grantScope.trim();
    if (!SCOPE_PATTERN.test(scope) || loadedGrantScope !== scope) {
      setError('Load grants for this exact agent scope before changing access.');
      return;
    }
    const constraints: Record<string, unknown> = {};
    if (capability.requiresGmailLabels) {
      const labels = parseAllowedLabelIds(allowedLabels[capability.capabilityId] || '');
      if (!labels) {
        setError('Use one or more distinct Gmail user-label IDs (Label_...) for this grant.');
        return;
      }
      constraints.allowedLabelIds = labels;
    }
    const input: ConnectorAgentGrantInput = {
      grantScope: scope,
      connectorId: capability.connectorId,
      capabilityId: capability.capabilityId,
      constraints,
    };
    const id = grantId(capability);
    setError('');
    setNotice('');
    setGrantSaving(id);
    try {
      await client.putAgentGrant(input);
      const refreshed = await client.listAgentGrants(scope);
      setGrants(refreshed);
      setLoadedGrantScope(scope);
      setNotice(`Grant saved for ${capability.capabilityId}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The agent grant could not be saved.');
    } finally {
      setGrantSaving(null);
    }
  };

  const revokeGrant = async (grant: ConnectorAgentGrant) => {
    const id = grantId(grant);
    const input: ConnectorAgentGrantDeleteInput = {
      grantScope: grant.grantScope,
      connectorId: grant.connectorId,
      capabilityId: grant.capabilityId,
    };
    setError('');
    setNotice('');
    setGrantSaving(id);
    try {
      await client.deleteAgentGrant(input);
      const refreshed = await client.listAgentGrants(grant.grantScope);
      setGrants(refreshed);
      setLoadedGrantScope(grant.grantScope);
      setConfirmRevokeGrantId(null);
      setNotice(`Grant removed for ${grant.capabilityId}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The agent grant could not be removed.');
    } finally {
      setGrantSaving(null);
    }
  };

  const copyCredential = async () => {
    if (!oneTimeCredential) return;
    setCopyMessage('');
    try {
      const clipboard = window.navigator.clipboard;
      if (!clipboard?.writeText) throw new Error('Clipboard unavailable.');
      await clipboard.writeText(oneTimeCredential);
      setCopyMessage('Copied. Store it in an approved secret manager.');
    } catch {
      credentialInput.current?.select();
      setCopyMessage('Clipboard unavailable. The credential is selected so you can copy it manually.');
    }
  };

  const clearCredential = () => {
    setOneTimeCredential(null);
    setCopyMessage('');
  };

  const handleGrantScopeChange = (value: string) => {
    setGrantScope(value);
    setLoadedGrantScope('');
    setGrants([]);
    setError('');
    setNotice('');
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto px-6 py-4 text-(--ge-ink)">
      <div className="mx-auto max-w-[1400px] space-y-4">
        {/* The tab names this view. One line says the rule that matters. */}
        <header>
          <h2 className="sr-only">Agent keys &amp; grants</h2>
          <p className="text-[13px] text-(--ge-ink-2)">An agent may do only what you turn on here and grant to its key. Everything else stays off.</p>
        </header>

        {(error || notice) && (
          <div className={`rounded-xl border px-4 py-3 text-sm ${error ? 'border-rose-300/20 bg-rose-400/[0.07] text-rose-100' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-accent)'}`}
            role={error ? 'alert' : 'status'}>
            {error || notice}
          </div>
        )}

        {oneTimeCredential && (
          <section className="rounded-2xl border border-amber-300/30 bg-amber-300/[0.07] p-4 sm:p-5"
            role="status" aria-labelledby="agent-key-secret-title">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-200" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <h3 id="agent-key-secret-title" className="font-semibold text-amber-50">Copy this one-time credential now</h3>
                <p className="mt-1 text-sm leading-relaxed text-amber-100/80">
                  It will not be stored in this browser or shown again. Keep it in an approved secret manager; never paste it into chat, tickets, or logs.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input ref={credentialInput} aria-label="One-time agent credential" autoComplete="off" spellCheck={false}
                    readOnly value={oneTimeCredential}
                    className="min-w-0 flex-1 rounded-lg border border-amber-200/20 bg-(--ge-field) px-3 py-2 font-mono text-xs text-amber-50 outline-none" />
                  <button type="button" onClick={() => void copyCredential()}
                    className="ge-btn ge-btn-small">
                    <Copy className="h-4 w-4" aria-hidden="true" /> Copy credential
                  </button>
                </div>
                {copyMessage && <p className="mt-2 text-xs text-amber-100/80" role="status">{copyMessage}</p>}
                <div className="mt-4 flex justify-end">
                  <button type="button" onClick={clearCredential}
                    className="ge-btn ge-btn-small">
                    Close and clear credential
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <section className="ge-card p-4 sm:p-5" aria-labelledby="agent-keys-heading">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 id="agent-keys-heading" className="flex items-center gap-2 font-semibold text-(--ge-ink)">
                  <KeyRound className="h-4 w-4 text-(--ge-accent)" aria-hidden="true" /> Agent keys
                </h3>
                <p className="mt-1 text-xs text-(--ge-ink-3)">Keys in one scope share that scope’s grants.</p>
              </div>
              <button type="button" onClick={() => void refreshKeys()} disabled={keysLoading}
                className="ge-btn ge-btn-small">
                <RefreshCw className={`h-3.5 w-3.5 ${keysLoading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
              </button>
            </div>

            <form onSubmit={(event) => void createKey(event)} className="mt-4 grid gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="block text-xs font-semibold text-(--ge-ink-2)">
                Grant scope
                <input value={newKeyScope} onChange={(event) => setNewKeyScope(event.target.value)} maxLength={134}
                  placeholder="agent:research" autoComplete="off"
                  className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2 text-sm font-normal text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3)" />
              </label>
              <label className="block text-xs font-semibold text-(--ge-ink-2)">
                Key label
                <input value={newKeyLabel} onChange={(event) => setNewKeyLabel(event.target.value)} maxLength={80}
                  placeholder="Assistant" autoComplete="off"
                  className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2 text-sm font-normal text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3)" />
              </label>
              <button type="submit" disabled={keySaving || Boolean(oneTimeCredential)}
                className="ge-btn ge-btn-primary">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> {keySaving ? 'Creating…' : 'Create key'}
              </button>
            </form>
            {oneTimeCredential && <p className="mt-2 text-xs text-amber-100/75">Clear the current one-time credential above before creating another key.</p>}

            <div className="mt-4 space-y-2" aria-live="polite">
              {keysLoading && keys.length === 0 ? <p className="py-4 text-center text-xs text-(--ge-ink-3)">Loading agent keys…</p>
                : keys.length === 0 ? <p className="rounded-xl border border-dashed border-(--ge-hair) px-4 py-5 text-center text-sm text-(--ge-ink-3)">No agent keys yet. Create one for the agent you want to connect.</p>
                  : keys.map((key) => (
                    <article key={key.id} className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-(--ge-ink)">{key.label}</span>
                            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${key.revokedAt ? 'border-(--ge-hair) text-(--ge-ink-3)' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-accent)'}`}>
                              {key.revokedAt ? 'Revoked' : 'Active'}
                            </span>
                          </div>
                          <code className="mt-1 block break-all text-[11px] text-(--ge-accent)">{key.grantScope}</code>
                          <p className="mt-1 text-[11px] text-(--ge-ink-3)">Created {formatDate(key.createdAt)}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <button type="button" disabled={grantsLoading}
                            onClick={() => void loadGrants(key.grantScope)}
                            className="ge-btn ge-btn-small">
                            Manage grants
                          </button>
                          {!key.revokedAt && (confirmRevokeKeyId === key.id ? (
                            <>
                              <button type="button" disabled={keyRevoking === key.id} onClick={() => void revokeKey(key.id)}
                                className="ge-btn ge-btn-small ge-btn-danger">
                                {keyRevoking === key.id ? 'Revoking…' : 'Confirm revoke'}
                              </button>
                              <button type="button" onClick={() => setConfirmRevokeKeyId(null)}
                                className="ge-btn ge-btn-small">Keep key</button>
                            </>
                          ) : (
                            <button type="button" onClick={() => setConfirmRevokeKeyId(key.id)}
                              className="ge-btn ge-btn-small ge-btn-danger">Revoke key</button>
                          ))}
                        </div>
                      </div>
                    </article>
                  ))}
            </div>
          </section>

          <AppFeatureSwitches />

          <section className="ge-card p-4 sm:p-5" aria-labelledby="agent-grants-heading">
            <div>
              <h3 id="agent-grants-heading" className="flex items-center gap-2 font-semibold text-(--ge-ink)">
                <ShieldCheck className="h-4 w-4 text-(--ge-accent)" aria-hidden="true" /> Capability grants
              </h3>
              <p className="mt-1 text-xs text-(--ge-ink-3)">A grant is scoped to every key using the same agent scope.</p>
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="block min-w-0 flex-1 text-xs font-semibold text-(--ge-ink-2)">
                Agent grant scope
                <input value={grantScope} onChange={(event) => handleGrantScopeChange(event.target.value)} maxLength={134}
                  placeholder="agent:research" autoComplete="off" disabled={grantsLoading || Boolean(grantSaving)}
                  className="mt-1.5 w-full rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2 text-sm font-normal text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3) disabled:opacity-60" />
              </label>
              <button type="button" disabled={grantsLoading || Boolean(grantSaving)} onClick={() => void loadGrants()}
                className="ge-btn ge-btn-small">
                <RefreshCw className={`h-3.5 w-3.5 ${grantsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                {grantsLoading ? 'Loading…' : 'Load grants'}
              </button>
            </div>

            {loadedGrantScope === grantScope.trim() && loadedGrantScope ? (
              <div className="mt-4 space-y-3">
                {GRANT_CAPABILITIES.map((capability) => {
                  const activeGrant = grants.find((grant) => grant.connectorId === capability.connectorId
                    && grant.capabilityId === capability.capabilityId);
                  const id = grantId(capability);
                  const isSaving = grantSaving === id;
                  return (
                    <article key={id} className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-(--ge-ink)">{capability.title}</h4>
                            {activeGrant ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-0.5 text-[11px] font-semibold text-(--ge-accent)">
                                <Check className="h-3 w-3" aria-hidden="true" /> Granted
                              </span>
                            ) : <span className="rounded-full border border-(--ge-hair) px-2 py-0.5 text-[11px] font-semibold text-(--ge-ink-3)">Default deny</span>}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-(--ge-ink-3)">{capability.description}</p>
                          <p className="mt-1 font-mono text-[11px] text-(--ge-ink-3)">{capability.connectorId} · {capability.capabilityId}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          {activeGrant && confirmRevokeGrantId === id ? (
                            <>
                              <button type="button" disabled={isSaving} onClick={() => void revokeGrant(activeGrant)}
                                className="ge-btn ge-btn-small ge-btn-danger">
                                {isSaving ? 'Removing…' : 'Confirm removal'}
                              </button>
                              <button type="button" onClick={() => setConfirmRevokeGrantId(null)}
                                className="ge-btn ge-btn-small">Keep grant</button>
                            </>
                          ) : activeGrant ? (
                            <button type="button" disabled={Boolean(grantSaving)} onClick={() => setConfirmRevokeGrantId(id)}
                              className="ge-btn ge-btn-small ge-btn-danger">Revoke grant</button>
                          ) : (
                            <button type="button" disabled={Boolean(grantSaving)} onClick={() => void saveGrant(capability)}
                              className="ge-btn ge-btn-small">
                              {isSaving ? 'Saving…' : 'Grant capability'}
                            </button>
                          )}
                        </div>
                      </div>
                      {capability.requiresGmailLabels && (
                        <label className="mt-3 block max-w-xl text-xs font-semibold text-(--ge-ink-2)">
                          Allowed Gmail user-label IDs
                          <textarea rows={2} value={allowedLabels[capability.capabilityId] || ''}
                            onChange={(event) => setAllowedLabels((previous) => ({ ...previous, [capability.capabilityId]: event.target.value }))}
                            disabled={Boolean(grantSaving)} placeholder="Label_project, Label_research" autoComplete="off"
                            className="mt-1.5 w-full resize-y rounded-lg border border-(--ge-hair) bg-(--ge-field) px-3 py-2 font-mono text-xs text-(--ge-ink) outline-none placeholder:text-(--ge-ink-3) disabled:opacity-60" />
                          <span className="mt-1 block font-normal text-(--ge-ink-3)">Required: 1–16 distinct Label_... IDs. System labels are not accepted.</span>
                        </label>
                      )}
                      {capability.approvalGated && (
                        <p className="mt-2 rounded-lg border border-amber-200/10 bg-amber-200/[0.035] px-2.5 py-2 text-[11px] text-amber-100/70">
                          You still approve each action yourself.
                        </p>
                      )}
                    </article>
                  );
                })}
                <p className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] px-3 py-2.5 text-xs leading-relaxed text-(--ge-accent)">
                  These controls add or remove agent grants only. Connector-wide provider settings and account connections are unchanged; a grant alone does not make a disabled capability callable.
                </p>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-(--ge-hair) px-4 py-6 text-center">
                <p className="text-sm text-(--ge-ink-3)">Load one scope to inspect its grants.</p>
                <p className="mt-1 text-xs text-(--ge-ink-3)">No grant is created until you explicitly choose a capability and save it.</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
