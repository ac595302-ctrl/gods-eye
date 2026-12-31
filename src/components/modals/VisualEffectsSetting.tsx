import { useEffect, useState } from 'react';
import { lightEffectsFor, onVisualEffectsChange, readVisualEffectsChoice, setVisualEffectsChoice, weakGraphicsReason, type VisualEffectsChoice } from '../../platform/effects/visualEffects';

/** Settings › General: visual effects for this device. Applies at once; it is not part of the saved account settings. */
export default function VisualEffectsSetting() {
  const [choice, setChoice] = useState<VisualEffectsChoice>(readVisualEffectsChoice);
  const [reason, setReason] = useState(weakGraphicsReason);
  useEffect(() => onVisualEffectsChange(() => { setChoice(readVisualEffectsChoice()); setReason(weakGraphicsReason()); }), []);
  const light = lightEffectsFor(choice);
  return <section className="reader-summary-settings visual-effects-setting" aria-label="Visual effects">
    <header><h2>Visual effects</h2><p>Light turns off the blur behind panels, for a TV or an older computer.</p></header>
    <label>On this device<select className="ge-control" aria-label="Visual effects" value={choice} onChange={event => { const next = event.target.value as VisualEffectsChoice; setVisualEffectsChoice(next); setChoice(next); }}>
      <option value="auto">Automatic</option>
      <option value="full">Full</option>
      <option value="light">Light</option>
    </select></label>
    <p role="status">{choice === 'auto' ? (reason ? `Automatic uses Light here: ${reason}.` : 'Automatic uses Full here.') : ''}</p>
  </section>;
}
