import React, { useCallback, useEffect, useId, useRef, useState } from 'react';

const SETTINGS_URL = '/api/connectors/settings/gmail';

type SettingState = 'loading' | 'ready' | 'error';
type GmailApprovalSettings = { sendEnabled: boolean; draftEnabled: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readSettings(response: Response): Promise<GmailApprovalSettings> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(payload) && typeof payload.error === 'string'
      ? payload.error
      : `Gmail approval settings could not be read or saved (HTTP ${response.status}).`;
    throw new Error(message);
  }
  if (!isRecord(payload) || typeof payload.sendEnabled !== 'boolean' || typeof payload.draftEnabled !== 'boolean') {
    throw new Error('The Gmail approval settings service returned an invalid response.');
  }
  return { sendEnabled: payload.sendEnabled, draftEnabled: payload.draftEnabled };
}

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message && error.message !== 'Failed to fetch') return error.message;
  return 'Could not reach the connector settings service. Check the connection and retry.';
}

export default function GmailApprovalControl() {
  const inputId = useId();
  const statusId = useId();
  const [state, setState] = useState<SettingState>('loading');
  const [settings, setSettings] = useState<GmailApprovalSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const requestRef = useRef<AbortController | null>(null);

  const loadSetting = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setState('loading');
    setError(null);
    setAnnouncement('');
    try {
      const response = await fetch(SETTINGS_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      const currentSettings = await readSettings(response);
      if (controller.signal.aborted) return;
      setSettings(currentSettings);
      setState('ready');
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause));
      setState('error');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }, []);

  const enabled = settings && settings.sendEnabled === settings.draftEnabled
    ? settings.sendEnabled
    : null;

  useEffect(() => {
    void loadSetting();
    return () => requestRef.current?.abort();
  }, [loadSetting]);

  const changeSetting = async (nextValue: boolean) => {
    if (state !== 'ready' || !settings || (enabled !== null && enabled === nextValue) || saving) return;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setSaving(true);
    setError(null);
    setAnnouncement('');
    try {
      const response = await fetch(SETTINGS_URL, {
        method: 'PATCH',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify({ enabled: nextValue }),
      });
      const savedSettings = await readSettings(response);
      if (controller.signal.aborted) return;
      setSettings(savedSettings);
      setAnnouncement(savedSettings.sendEnabled && savedSettings.draftEnabled
        ? 'Gmail send and draft approvals are on.'
        : !savedSettings.sendEnabled && !savedSettings.draftEnabled
          ? 'Gmail send and draft approvals are off.'
          : 'Gmail send and draft settings differ.');
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(`Could not update the Gmail approval setting. ${errorMessage(cause)}`);
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  };

  return (
    <section aria-label="Gmail approval setting" aria-busy={state === 'loading' || saving} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-(--ge-hair) px-4 py-3 sm:px-6">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-(--ge-ink-2)">Gmail approval</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-(--ge-ink-3)">
          {saving && 'Saving…'}
          {!saving && state === 'ready' && enabled === true && 'On · each Gmail send or draft waits for your approval.'}
          {!saving && state === 'ready' && enabled === false && 'Off · God’s Eye cannot send or draft Gmail. Approval is never skipped.'}
          {!saving && state === 'ready' && enabled === null && settings && `Mixed · send ${settings.sendEnabled ? 'On' : 'Off'} / draft ${settings.draftEnabled ? 'On' : 'Off'}. Choosing On or Off applies to both.`}
          {state === 'loading' && 'Loading the current setting…'}
          {state === 'error' && 'Current setting unavailable; no change has been made.'}
        </p>
      </div>

      {state === 'ready' && settings && <fieldset disabled={saving} aria-describedby={statusId} className="flex shrink-0 items-center rounded-lg border border-(--ge-hair) [background:var(--ge-inset)] p-0.5 text-xs font-semibold disabled:opacity-60">
        <legend className="sr-only">Enable Gmail send and draft approval requests</legend>
        {([['on', true, 'On'], ['off', false, 'Off']] as const).map(([value, choice, label]) => (
          <label key={value} className={`relative inline-flex cursor-pointer items-center rounded-md px-3.5 py-1 transition-colors has-[:focus-visible]:[background:var(--ge-inset)] ${enabled === choice ? (choice ? '[background:var(--ge-sidebar-selection)] text-(--ge-sel-ink)' : '[background:var(--ge-inset)] text-(--ge-ink)') : 'text-(--ge-ink-3) hover:text-(--ge-ink-2)'}`}>
            <input
              id={`${inputId}-${value}`}
              type="radio"
              name={inputId}
              value={value}
              checked={enabled === choice}
              onChange={() => void changeSetting(choice)}
              className="sr-only"
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>}

      {state === 'error' && <button type="button" onClick={() => void loadSetting()} className="ge-btn ge-btn-small shrink-0">Retry setting</button>}
      {state === 'ready' && error && <button type="button" onClick={() => void loadSetting()} className="ge-btn ge-btn-small shrink-0">Refresh setting</button>}
      <p id={statusId} role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'} className={error ? 'basis-full text-[11px] leading-relaxed text-rose-100' : 'sr-only'}>
        {error || announcement || (saving ? 'Saving Gmail approval setting.' : '')}
      </p>
    </section>
  );
}
