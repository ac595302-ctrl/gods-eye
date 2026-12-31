import React from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { setRadioVolume, useRadioVolume } from './radioPlayback';

/** The radio's volume, drawn like the app's other sliders (a thin track with its filled part, a round thumb). The icon
 * mutes and restores the last level. */
let lastLevel = 0.8;
export default function RadioVolume() {
  const volume = useRadioVolume();
  const Icon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return <span className="radio-volume">
    <button type="button" className="radio-volume-mute" aria-label={volume === 0 ? 'Turn the radio sound on' : 'Mute the radio'} title={volume === 0 ? 'Sound on' : 'Mute'}
      onClick={() => { if (volume > 0) { lastLevel = volume; setRadioVolume(0); } else setRadioVolume(lastLevel || 0.8); }}><Icon aria-hidden="true" /></button>
    <input type="range" min={0} max={1} step={0.05} value={volume} aria-label="Radio volume" aria-valuetext={`${Math.round(volume * 100)} percent`}
      style={{ '--radio-volume-fill': `${Math.round(volume * 100)}%` } as React.CSSProperties} onChange={(event) => setRadioVolume(Number(event.target.value))} />
  </span>;
}
