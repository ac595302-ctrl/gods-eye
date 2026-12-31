import { isMapReport, MAP_CONTEXT_LIMIT, requireIndependentContext } from '../contracts/reportScope';
import { mapArticleReferences } from '../runtime/reportArticles';
import type { PostDrafts } from '../runtime/postDrafts';
import { noJson } from '../../../shared/noJson';
import React, { useEffect, useState } from 'react';
import { Bot, Download, FileJson, FileText, FileType, FolderPlus, Globe, Mail, Presentation, Send, X } from 'lucide-react';
import type { StudioReport } from '../contracts/report';
import { reportAgentBrief, reportGrokBotText, reportHtml, reportMessageMarkdown, reportPublicSources, reportPlainText } from '../runtime/reportPublish';
import { useReportAction } from './useReportAction';
import ReportPost from './ReportPost';
import { openInGrokBot, useGrokBotConnection } from '../../external-apps/runtime/grokBot';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { gmailClient } from '../../external-apps/runtime/gmailClient';
import { useAppStore } from '../../../store/useAppStore';

/** Publish a saved report (news program pass 3). Every action needs the operator: compose pages open with the text
 * filled in for the chosen account and place (ReportPost.tsx), Bluesky and the website webhook post only after a second, explicit confirmation, a Gmail draft goes
 * through the existing approval flow, and an agent hand-off only fills the agent's message box (Codex, OpenCode, or
 * Grok Bot as set up in External Apps, Connections; 14 Dec 2026). Opening this panel
 * reads the configured targets; it posts nothing and runs no model. */
type Targets = { bluesky: { connected: boolean; handle: string | null }; webhook: { configured: boolean; host: string | null } };
type Result = { kind: 'ok' | 'error'; text: string; href?: string } | null;

type Engine = 'codex' | 'opencode' | 'grokbot';
const ENGINE_LABEL: Record<Engine, string> = { codex: 'Codex', opencode: 'OpenCode', grokbot: 'Grok Bot' };
const fileName = (title: string) => (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'report') + '.html';
async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(noJson) as T & { error?: string };
  if (!response.ok) throw Error(typeof body.error === 'string' && body.error.length < 300 ? body.error : `The request failed (HTTP ${response.status}).`);
  return body;
}

/** Every way out of the studio in one place (owner, 25 Dec 2026: group by what things do): a file, a post, an email, an
 * agent. The way that was used last opens first. */
const SHARE_TABS = ['file', 'post', 'email', 'agent'] as const;
type ShareTab = typeof SHARE_TABS[number];
let lastTab: ShareTab = 'file';
export interface ReportFileActions { exporting: boolean; onStop(): void; onPdf(): void; onWord(): void; onSlides(): void; onData(): void; onSave(): void }

export default function ReportPublish({ report, postDrafts, onClose, files: { exporting, onStop, onPdf, onWord, onSlides, onData, onSave } }: { report: StudioReport; postDrafts: PostDrafts; onClose(): void; files: ReportFileActions }) {
  const hasMap = report.answer.includes('/api/workspace/originals/');
  const mapReport = isMapReport(report);
  const [tab, setTab] = useState<ShareTab>(lastTab);
  const check = useReportAction(report, tab);
  const open = (next: ShareTab) => { lastTab = next; setTab(next); setConfirming(null); setResult(null); };
  const openWindow = useAppStore(state => state.openWindow);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [confirming, setConfirming] = useState<'webhook' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [to, setTo] = useState('');
  const [engine, setEngine] = useState<Engine>('codex');
  const grokBot = useGrokBotConnection();
  const owner = useOwnerWindow();
  const [instructions, setInstructions] = useState('');
  useEffect(() => { setConfirming(null); setResult(null); }, [report.id, report.updatedAt]);
  useEffect(() => {
    const owner = new AbortController();
    fetch('/api/report-studio/publish/targets', { credentials: 'same-origin', signal: owner.signal }).then(response => json<Targets>(response)).then(setTargets).catch(() => { if (!owner.signal.aborted) setTargets(null); });
    return () => owner.abort();
  }, []);

  const run = async (name: string, action: () => Promise<Result>) => {
    if (busy) return;
    setBusy(name); setResult(null);
    try { setResult(await action()); } catch (error) { setResult({ kind: 'error', text: error instanceof Error ? error.message : 'That did not work. Nothing was published.' }); }
    finally { setBusy(null); setConfirming(null); }
  };
  const downloadPage = () => run('page', async () => {
    const signal = await check('local');
    const html = await reportHtml(report, { drawings: true, signal });
    signal.throwIfAborted();
    await check('local');
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const link = document.createElement('a'); link.href = url; link.download = fileName(report.title); link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { kind: 'ok', text: 'Web page downloaded with the report and its sources.' };
  });
  const sendWebhook = () => run('webhook', async () => {
    const signal = await check('outbound');
    const html = await reportHtml(report, { signal });
    signal.throwIfAborted();
    const sent = await json<{ host: string }>(await fetch('/api/report-studio/publish/webhook', { method: 'POST', signal, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed: true, mapPins: report.mapEvidence?.parents, mapArticles: mapArticleReferences(report), report: {
      id: report.id, title: reportMessageMarkdown(report.title).slice(0, 200), format: report.style?.format, html, markdown: reportMessageMarkdown(report.answer),
      citations: reportPublicSources(report).slice(0, 500).map(citation => ({ title: citation.title.slice(0, 1000), ...(citation.url ? { url: citation.url.slice(0, 4000) } : {}) })),
    } }) }));
    return { kind: 'ok', text: `Sent to ${sent.host}.` };
  });
  const gmailDraft = () => run('gmail', async () => {
    requireIndependentContext(report, 'email');
    const recipients = to.split(',').map(item => item.trim()).filter(Boolean);
    const html = await reportHtml(report);
    await check('outbound');
    const outcome = await gmailClient.saveGmailDraft({ requestKey: crypto.randomUUID(), to: recipients, subject: reportMessageMarkdown(report.title), html, text: reportPlainText(reportMessageMarkdown(report.answer)) });
    if (outcome.status === 'draft_saved') return { kind: 'ok', text: 'Draft saved in Gmail. Nothing was sent.' };
    if (outcome.status === 'awaiting_approval' || outcome.status === 'executing') return { kind: 'ok', text: 'The Gmail draft waits for your approval in Approvals. Nothing was sent.' };
    return { kind: 'error', text: 'Gmail did not save the draft. Check Gmail and Approvals before trying again.' };
  });
  const handOff = () => run('agent', async () => {
    requireIndependentContext(report, 'agent');
    await check('model');
    if (engine === 'grokbot') {
      openInGrokBot(reportGrokBotText(report, instructions), owner);
      return { kind: 'ok', text: 'Grok Bot opened with the report in its message box. Read it, then press Send there.' };
    }
    openWindow('flash-wire', 'External Apps', { provider: engine, agentDraft: { text: reportAgentBrief(report, instructions), sequence: Date.now() } });
    return { kind: 'ok', text: `${ENGINE_LABEL[engine]} opened with the report in a new message. Read it, then press Send there.` };
  });

  const way = (id: ShareTab, label: string, icon: React.ReactNode) => <button key={id} type="button" role="tab" id={`studio-share-tab-${id}`} aria-controls="studio-share-body" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className="ge-tab" onClick={() => open(id)}>{icon}{label}</button>;
  const file = (label: string, hint: string, icon: React.ReactNode, onRun: () => void, waiting = exporting, name = label) => <button type="button" className="studio-share-file" aria-label={name} disabled={waiting} onClick={onRun}><i aria-hidden="true">{icon}</i><strong>{label}</strong><small>{hint}</small></button>;
  return <aside className="studio-evidence-inspector studio-publish" aria-label="Share report" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <header><div><h3>Share</h3><p>Nothing leaves this Mac until you confirm it.</p></div><button type="button" aria-label="Close share panel" onClick={onClose}><X size={15}/></button></header>
    <div className="ge-tabs studio-share-ways" role="tablist" aria-label="Ways to share" onKeyDown={event => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const next = SHARE_TABS[(SHARE_TABS.indexOf(tab) + step + SHARE_TABS.length) % SHARE_TABS.length];
      open(next); event.currentTarget.querySelector<HTMLButtonElement>(`#studio-share-tab-${next}`)?.focus();
    }}>{way('file', 'File', <Download aria-hidden="true"/>)}{way('post', 'Post', <Send aria-hidden="true"/>)}{way('email', 'Email', <Mail aria-hidden="true"/>)}{way('agent', 'Agent', <Bot aria-hidden="true"/>)}</div>
    <div className="studio-publish-body" id="studio-share-body" role="tabpanel" aria-labelledby={`studio-share-tab-${tab}`}>
      {mapReport && (tab === 'email' || tab === 'agent') && <p className="studio-post-note">
        {MAP_CONTEXT_LIMIT[tab]} Use File to save a local copy or Post to review sharing options.
      </p>}
      {!mapReport && hasMap && (tab === 'email' || tab === 'agent') && <p className="studio-post-note">Outgoing text omits local map pictures. A standalone web page can include verified pictures.</p>}
      {tab === 'file' && <>
        {exporting && <div className="studio-share-working" role="status"><i className="studio-share-spin" aria-hidden="true"/><span>Making the file</span><button type="button" onClick={onStop}>Stop this export</button></div>}
        <div className="studio-share-files">
          {file('PDF', 'To read or print', <FileText size={19}/>, onPdf)}
          {file('Word', 'To edit, with numbered sources', <FileType size={19}/>, onWord)}
          {file('PowerPoint', 'One slide for each section', <Presentation size={19}/>, onSlides)}
          {file(busy === 'page' ? 'Preparing' : 'Web page', 'One file, opens in a browser', <Globe size={19}/>, () => void downloadPage(), !!busy, 'Download web page')}
        </div>
        <div className="studio-share-rows">
          <button type="button" className="studio-share-row" onClick={onSave}><FolderPlus size={17} aria-hidden="true"/><span><strong>Save to Unified Files</strong><small>Keep a copy in the app, with its sources</small></span></button>
          <button type="button" className="studio-share-row" aria-label="Source data" onClick={onData}><FileJson size={17} aria-hidden="true"/><span><strong>Source data</strong><small>{hasMap ? 'Report JSON. Pictures require access to the original Unified Memory records.' : 'The whole report as JSON for Report Studio'}</small></span></button>
        </div>
      </>}
      {tab === 'post' && <>
        <ReportPost postDrafts={postDrafts} report={report} bluesky={targets?.bluesky} busy={busy} run={run} onResult={setResult}/>
        <div className="studio-share-rows">
          {targets?.webhook.configured
            ? <button type="button" className="studio-share-row" aria-label={`Send to ${targets.webhook.host}`} onClick={() => setConfirming('webhook')} disabled={!!busy} aria-expanded={confirming === 'webhook'}><Globe size={17} aria-hidden="true"/><span><strong>Send to {targets.webhook.host}</strong><small>The report and its sources, to your own site</small></span></button>
            : <button type="button" className="studio-share-row" aria-label="Set up your own website" onClick={() => openWindow('settings', 'Settings', { initialTab: 'integrations' })}><Globe size={17} aria-hidden="true"/><span><strong>Your own website</strong><small>Add an HTTPS webhook in Settings, Integrations, to send reports there</small></span></button>}
        </div>
        {confirming === 'webhook' && targets?.webhook.configured && <div className="studio-publish-confirm" role="group" aria-label="Confirm website delivery">
          <p>This sends the report and its sources to {targets.webhook.host}. Send now?</p>
          <div><button type="button" className="studio-share-main" onClick={() => void sendWebhook()} disabled={!!busy}>{busy === 'webhook' ? 'Sending…' : 'Send report'}</button><button type="button" onClick={() => setConfirming(null)}>Cancel</button></div>
        </div>}
      </>}
      {!mapReport && tab === 'email' && <>
        <label className="studio-share-field"><span>To</span><input aria-label="Draft recipients" value={to} onChange={event => setTo(event.target.value)} placeholder="Recipients, separated by commas (optional)"/></label>
        <div className="studio-share-field"><span>Subject</span><p>{report.title}</p></div>
        <div className="studio-share-end"><button type="button" className="studio-share-main" onClick={() => void gmailDraft()} disabled={!!busy}><Mail size={14} aria-hidden="true"/>{busy === 'gmail' ? 'Saving…' : 'Create Gmail draft'}</button></div>
        <small>The draft holds the whole report with its sources. You read it in Gmail and send it there.</small>
      </>}
      {!mapReport && tab === 'agent' && <>
        <label className="studio-publish-field"><span>Who does the work</span><select aria-label="Agent for this report" value={engine} onChange={event => setEngine(event.target.value as Engine)}><option value="codex">Codex</option><option value="opencode">OpenCode</option><option value="grokbot">Grok Bot</option></select></label>
        <textarea aria-label="Instructions for the agent" value={instructions} maxLength={engine === 'grokbot' ? 300 : 2000} rows={4} onChange={event => setInstructions(event.target.value)} placeholder={engine === 'grokbot' ? 'What Grok Bot should do with this report, for example who to send it to. Empty: read it and wait.' : 'What the agent should do with this report. Empty: check each claim and list corrections.'}/>
        <div className="studio-share-end">{engine === 'grokbot' && <button type="button" onClick={() => openWindow('flash-wire', 'External Apps', { tab: 'connections' })}>{grokBot ? 'Change Bot' : 'Set up Grok Bot'}</button>}
          <button type="button" className="studio-share-main" disabled={!!busy} onClick={handOff}><Bot size={14} aria-hidden="true"/>Open in {ENGINE_LABEL[engine]}</button></div>
        <small>{engine === 'grokbot'
          ? `${grokBot ? (grokBot.botId ? 'Uses the Bot you chose' : 'Uses your primary Bot') : 'Uses your primary Bot until you set one up'}. Grok Bot takes 1,000 characters, so it gets the instructions, the title, the sources' links and the opening sentences. Nothing is sent until you press Send in Grok Bot.`
          : 'The report goes into a new message. Nothing is sent until you press Send there.'}</small>
      </>}
    </div>
    {result && <p className="studio-publish-result" role={result.kind === 'error' ? 'alert' : 'status'} data-kind={result.kind}>{result.text}{result.href && <> <a href={result.href} target="_blank" rel="noopener noreferrer">Open the post</a></>}</p>}
  </aside>;
}
