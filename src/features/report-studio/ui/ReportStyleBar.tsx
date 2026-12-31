import { useEffect, useId, useState } from 'react';
import { PencilLine } from 'lucide-react';
import { REPORT_FORMATS, REPORT_VOICE_PROMPT_MAX, REPORT_VOICES, REPORT_ACCURACY_RULE, reportFormat, reportVoice, type ReportStyle } from '../runtime/reportFormats';
import { saveReportVoicePrompt, useReportVoicePrompts } from '../runtime/reportVoices';
import type { ReportResearchMode } from '../runtime/reportWorkflow';

/** Format, voice and research mode for the next report turn (news program pass 3). Choosing runs nothing; the choice
 * applies when the operator sends. Each voice's prompt is editable; the accuracy rule is shown and always applies. */
export default function ReportStyleBar({ style, onStyle, mode, onMode, disabled, withFormat = true }: {
  /** The start screen has its own choice of format. */ withFormat?: boolean;
  style: ReportStyle; onStyle(style: ReportStyle): void; mode: ReportResearchMode; onMode(mode: ReportResearchMode): void; disabled: boolean;
}) {
  const prompts = useReportVoicePrompts();
  const voice = reportVoice(style.voice), format = reportFormat(style.format);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const editorId = useId();
  useEffect(() => { if (editing) { const base = voice.prompt.replace(/^VOICE:\s*/, ''); setDraft(prompts[voice.id] || base.charAt(0).toUpperCase() + base.slice(1)); } }, [editing, voice.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const edited = Boolean(prompts[voice.id]);
  // Owner, 11 Dec 2026: the row read as more header buttons ("there's like 2 buttons for new report"). It is now one
  // quiet line of three choices for the next turn; the voice editor opens from the small pencil beside the voice.
  return <div className="studio-research-mode studio-style-bar" role="group" aria-label="Next report">
    {withFormat && <label><span className="studio-style-label">Format</span><select aria-label="Report format" title={`${format.hint}. Reports have up to 10 minutes, including time to write the findings. Applies to the next turn; earlier attempts stay unchanged.`} value={style.format} disabled={disabled} onChange={event => onStyle({ ...style, format: event.target.value as ReportStyle['format'] })}>
      {REPORT_FORMATS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>}
    <label><span className="studio-style-label">Voice</span><select aria-label="Report voice" value={style.voice} disabled={disabled} onChange={event => { setEditing(false); onStyle({ ...style, voice: event.target.value as ReportStyle['voice'] }); }}>
      {REPORT_VOICES.map(item => <option key={item.id} value={item.id}>{item.label}{prompts[item.id] ? ' (edited)' : ''}</option>)}
    </select></label>
    <button type="button" className="studio-style-edit" aria-label="Edit voice" title="Edit voice" aria-expanded={editing} aria-controls={editorId} disabled={disabled} onClick={() => setEditing(value => !value)}><PencilLine size={13} aria-hidden="true"/></button>
    <label><span className="studio-style-label">Research</span><select aria-label="Report research mode" value={mode} disabled={disabled} onChange={event => onMode(event.target.value as ReportResearchMode)}>
      <option value="standard">Standard research</option><option value="expert-review">Eight-expert review</option>
    </select></label>
    {editing && <section id={editorId} className="studio-voice-editor" aria-label={`Edit the ${voice.label} voice`}>
      <label htmlFor={editorId + '-text'}>{voice.label} voice{edited ? ' · edited' : ''}</label>
      <textarea id={editorId + '-text'} value={draft} maxLength={REPORT_VOICE_PROMPT_MAX} rows={3} onChange={event => setDraft(event.target.value)}/>
      <small>{draft.length} of {REPORT_VOICE_PROMPT_MAX} characters. This rule always applies after the voice: {REPORT_ACCURACY_RULE.replace(/^ACCURACY RULE \(always applies, whatever the format or voice\):\s*/, '')}</small>
      <div>
        <button type="button" onClick={() => { saveReportVoicePrompt(voice.id, draft); setEditing(false); }} disabled={!draft.trim()}>Save voice</button>
        <button type="button" onClick={() => { saveReportVoicePrompt(voice.id, null); setEditing(false); }} disabled={!edited}>Reset to default</button>
        <button type="button" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </section>}
  </div>;
}
