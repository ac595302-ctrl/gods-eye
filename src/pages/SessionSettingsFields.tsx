import React from 'react';
import { SESSION_FEATURES, type SessionSettings } from '../platform/sessions/sessionSettings';

/** The switches of one session, or of every session (Setup › General). */
export default function SessionSettingsFields({ value, onChange, disabled = false }: { value: SessionSettings; onChange(next: SessionSettings): void; disabled?: boolean }) {
  const descriptionId = React.useId();
  const toggle = (id: string) => onChange({ ...value, off: value.off.includes(id) ? value.off.filter(item => item !== id) : [...value.off, id] });
  return <div className="session-settings">
    <label className="session-switch"><span><strong>Stream Global Feed into Memory</strong>
      <small id={descriptionId}>{value.feed ? 'Loaded articles are added to Unified Memory automatically.' : 'You can still read the feed and save individual articles.'}</small></span>
      <span className="session-feed-state" aria-hidden="true">{value.feed ? 'On' : 'Off'}</span>
      <input className="session-feed-switch" type="checkbox" role="switch" aria-label="Stream Global Feed into Memory" aria-describedby={descriptionId} checked={value.feed} disabled={disabled} onChange={event => onChange({ ...value, feed: event.target.checked })}/></label>
    <fieldset disabled={disabled}><legend>Choose which other features can save to Memory</legend><div className="session-sources">
      {SESSION_FEATURES.map(feature => <button key={feature.id} type="button" aria-pressed={!value.off.includes(feature.id)} title={feature.contributes} onClick={() => toggle(feature.id)}>{feature.label}</button>)}
    </div></fieldset>
  </div>;
}
