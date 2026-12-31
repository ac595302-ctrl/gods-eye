import React from 'react';
import { SESSION_FEATURES, type SessionSettings } from '../platform/sessions/sessionSettings';

/** The switches of one session, or of every session (Setup › General). */
export default function SessionSettingsFields({ value, onChange, disabled = false }: { value: SessionSettings; onChange(next: SessionSettings): void; disabled?: boolean }) {
  const toggle = (id: string) => onChange({ ...value, off: value.off.includes(id) ? value.off.filter(item => item !== id) : [...value.off, id] });
  return <div className="session-settings">
    <label className="session-switch"><span><strong>Stream Global Feed into Memory</strong><small>Keeps loaded articles in Unified Memory. Off: articles still load and can be saved one by one.</small></span>
      <input type="checkbox" role="switch" checked={value.feed} disabled={disabled} onChange={event => onChange({ ...value, feed: event.target.checked })}/></label>
    <fieldset disabled={disabled}><legend>Save to Memory from</legend><div className="session-sources">
      {SESSION_FEATURES.map(feature => <button key={feature.id} type="button" aria-pressed={!value.off.includes(feature.id)} title={feature.contributes} onClick={() => toggle(feature.id)}>{feature.label}</button>)}
    </div></fieldset>
  </div>;
}
