import { useEffect, useId, useRef } from 'react';
import { megabytes, SPEECH_LANGUAGES, SPEECH_MODEL, SPEECH_NEEDED, speechModelBytes, type SpeechState } from '../shared/speech';
import { chooseSpeechLanguage, downloadSpeech, removeSpeech, stopSpeechDownload, useSpeech } from './speechClient';

const names = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
// The browser has no English name for some of the model's languages and gives the code back.
const MORE_NAMES: Record<string, string> = { ba: 'Bashkir', bo: 'Tibetan', haw: 'Hawaiian', ln: 'Lingala', oc: 'Occitan', sa: 'Sanskrit', tt: 'Tatar' };
const languageName = (code: string) => { const name = names?.of(code === 'jw' ? 'jv' : code) || code; return name === code ? MORE_NAMES[code] || code : name; };
const languages = SPEECH_LANGUAGES.map((code) => ({ code, name: languageName(code) })).sort((a, b) => a.name.localeCompare(b.name));
const quiet = () => undefined;

function Language({ state }: { state: SpeechState }) {
  const id = useId();
  return <div className="speech-language"><label htmlFor={id}>Spoken language</label>
    <select id={id} value={state.language} onChange={(event) => void chooseSpeechLanguage(event.target.value).catch(quiet)}>
      <option value="auto">Automatic</option>
      {languages.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
    </select></div>;
}

/** The one place that sets speech up, shown where it is needed: under a microphone, in Echo, in the call room, beside a
 * station or a clip, and in Settings. The download starts only from its button, which names the size. */
export default function SpeechSetup({ reason, onReady, removable = false }: { reason?: string; onReady?(): void; removable?: boolean }) {
  const { state, failure } = useSpeech();
  const wasReady = useRef<boolean | null>(null), ready = state?.model === 'ready', told = useRef(onReady); told.current = onReady;
  useEffect(() => { if (!state) return; if (ready && wasReady.current === false) told.current?.(); wasReady.current = ready; }, [ready, state]);
  const total = megabytes(state?.total || speechModelBytes()), here = megabytes(state?.received || 0);
  return <section className="speech-setup" aria-label="Speech to text">
    {!ready && <p>{reason || SPEECH_NEEDED} It downloads once ({total} MB) and then works without a connection. Recordings stay on this computer.</p>}
    {ready && <p role="status">Speech is ready on this computer. Recordings stay here.</p>}
    {state?.model === 'downloading' && <div className="speech-progress" role="status">
      <progress max={state.total} value={state.received} aria-label="Download of the speech model"/><span>{here} of {total} MB</span></div>}
    {(state?.problem || failure) && <p className="speech-problem" role="alert">{failure || state?.problem}</p>}
    <div className="speech-actions">
      {!ready && state?.model !== 'downloading' && <button type="button" className="ge-btn ge-btn-primary ge-btn-small" onClick={() => void downloadSpeech().catch(quiet)}>
        {here ? `Continue download (${here} of ${total} MB)` : `Download speech model (${total} MB)`}</button>}
      {state?.model === 'downloading' && <button type="button" className="ge-btn ge-btn-small" onClick={() => void stopSpeechDownload().catch(quiet)}>Stop</button>}
      {removable && (ready || state?.model === 'missing' && here > 0) && <button type="button" className="ge-btn ge-btn-small" onClick={() => void removeSpeech().catch(quiet)}>{ready ? `Remove model (${total} MB)` : 'Remove the downloaded part'}</button>}
      {state && <Language state={state}/>}
    </div>
  </section>;
}

/** Settings › General. */
export function SpeechSetting() {
  return <section className="reader-summary-settings speech-setting" aria-label="Speech to text settings">
    <header><div><h2>Speech to text</h2><p>For dictation, Echo, call transcripts, radio and video clips. Model: Whisper base, {SPEECH_MODEL.licence} licence.</p></div></header>
    <SpeechSetup removable/>
  </section>;
}
