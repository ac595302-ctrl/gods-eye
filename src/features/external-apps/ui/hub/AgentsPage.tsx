import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy } from 'lucide-react';
import { PictureHeader, RowList, SectionHead, SwitchRow } from '../../../../shared/ui/hubParts';
import { askFirst } from '../../../../shared/ui/askFirst';
import { useOptionalConnectorApprovalAccess } from '../../../../components/layout/ConnectorApprovalAccess';
import { AGENT_APP_NAME, AGENT_APPS, type AgentActivity, type AgentApp, type AgentAppState } from '../../shared/hub';
import { hubRequest } from '../../runtime/hub';
import { AppMark } from './marks';
import { shortTime } from './rowWords';
import './hub.css';

type Data = { apps: AgentAppState[]; activity: AgentActivity[] };
const MAY: Array<['read' | 'prepare' | 'send', string, string]> = [
  ['read', 'Read', 'Search your Memory, alerts, prices and saved reports. Private records stay out.'],
  ['prepare', 'Prepare', 'Draft a report, an alert rule or a map picture. Nothing is saved until you approve it.'],
  ['send', 'Send', 'Write in Discord, Telegram or mail. You see each message first.'],
];
/** What a person can ask, by what they allow. The words name God's Eye, so that the other app knows where to look. */
const ASK: Array<['read' | 'prepare' | 'send', string]> = [
  ['read', 'What do I have in God’s Eye about shipping in the Red Sea? Show the sources.'],
  ['read', 'Read my God’s Eye alerts from today and tell me which ones matter most.'],
  ['prepare', 'Write a one-page report from my God’s Eye records on this subject and save it there.'],
  ['prepare', 'Make a God’s Eye alert for new sanctions on oil tankers.'],
  ['send', 'Send that summary to my Discord with God’s Eye.'],
];
/** What a person must know about one of them before they add it. */
const ABOUT: Partial<Record<AgentApp, string>> = {
  grok: 'This is Grok in a terminal window. Grok Bot, the app, takes its tools from your Grok account, so it cannot search here. God’s Eye can send alerts and reports to it.',
};
const markOf = (name: string) => AGENT_APPS.find(id => AGENT_APP_NAME[id] === name) || '';

/** Letting another AI app on this computer use God's Eye, in three choices (owner, 19 Dec 2026: "I have no idea what
 * that does. It's hard to use as well"). The earlier keys and single grants stay one press away. */
export default function AgentsPage({ active, details }: { active: boolean; details: React.ReactNode }) {
  const [data, setData] = useState<Data | null>(null), [app, setApp] = useState<AgentApp>('claude'), [error, setError] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [copied, setCopied] = useState(false), [more, setMore] = useState(false), [asked, setAsked] = useState('');
  const [wanted, setWanted] = useState({ read: true, prepare: true, send: false }), approvals = useOptionalConnectorApprovalAccess();
  const load = useCallback((signal?: AbortSignal) => hubRequest<Data>('agents', undefined, signal).then(answer => { setData({ apps: answer.apps || [], activity: answer.activity || [] }); setError(''); }, reason => { if (!signal?.aborted) setError(reason instanceof Error ? reason.message : 'This page did not open.'); }), []);
  useEffect(() => { if (!active) return undefined; const run = new AbortController(); void load(run.signal); const look = () => { if (document.visibilityState === 'visible') void load(); }; window.addEventListener('focus', look); return () => { run.abort(); window.removeEventListener('focus', look); }; }, [active, load]);
  const state = data?.apps.find(entry => entry.app === app), name = AGENT_APP_NAME[app], may = state?.added ? { read: state.read, prepare: state.prepare, send: state.send } : wanted;
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); setNote(''); try { await work(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'It did not work. Try again.'); } finally { setBusy(false); } };
  const change = (part: Partial<typeof may>) => {
    const next = { ...may, ...part };
    if (!state?.added) { setWanted(next); return; }
    setData(current => current && { ...current, apps: current.apps.map(entry => entry.app === app ? { ...entry, ...next } : entry) });
    void run(async () => { await hubRequest(`agents/${app}/permissions`, next); }).then(() => load());
  };
  const add = (write: boolean) => run(async () => {
    const { app: added } = await hubRequest<{ app: AgentAppState }>(`agents/${app}/add`, { write });
    await hubRequest(`agents/${app}/permissions`, may);
    if (!write) { await navigator.clipboard.writeText(added.setting); setCopied(true); setTimeout(() => setCopied(false), 2500); setNote(`Paste it into ${added.settingFile}. ${again}`); await load(); return; }
    await load();
    const { actions } = await hubRequest<{ actions: number }>(`agents/${app}/check`, {});
    setNote(`The link works. ${name} finds ${actions} actions in God’s Eye.`);
  });
  const check = () => run(async () => { const { actions } = await hubRequest<{ actions: number }>(`agents/${app}/check`, {}); setNote(`The link works. ${name} finds ${actions} actions in God’s Eye.`); });
  const open = () => run(async () => { await hubRequest(`agents/${app}/open`, {}); });
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setAsked(text); setTimeout(() => setAsked(current => current === text ? '' : current), 2500); } catch { setNote('The words could not be copied.'); } };
  const again = state?.types ? `Type ${state.types} in a terminal window.` : `If ${name} was open, close it and open it again.`;
  const used = state?.lastUsedAt ? shortTime(state.lastUsedAt) : '', usedWords = used === 'now' ? 'just now' : /^\d/.test(used) ? `${used} ago` : `on ${used}`;
  const remove = async () => { if (await askFirst({ title: `Take God’s Eye out of ${name}?`, detail: `${name} can then not search or prepare anything here. Its setting is removed from ${state?.settingFile}.`, yes: 'Take it out' })) await run(async () => { await hubRequest(`agents/${app}/remove`, {}); setNote(`God’s Eye is out of ${name}.`); await load(); }); };
  const stopAll = async () => { if (await askFirst({ title: 'Stop every AI app?', detail: 'No other app can search or prepare anything in God’s Eye until you add it again.', yes: 'Stop all' })) await run(async () => { await hubRequest('agents-stop', {}); await load(); }); };
  if (more) return <section key="details" className="ge-hub hub-app" aria-label="Keys and details"><div className="hub-page-bar"><button type="button" className="ge-btn ge-btn-small" onClick={() => setMore(false)}><ArrowLeft size={15} strokeWidth={1.7} aria-hidden="true" />Agent access</button></div><div className="hub-scroll"><div className="hub-agent-details">{details}</div></div></section>;
  return <section className="ge-hub hub-scroll" aria-label="Agent access"><div className="ge-hub-page" data-wide="">
    <PictureHeader art="receiver" at="50% 30%" title="Let another AI use God’s Eye" lead="Ask in Claude, Grok or Gemini, and it answers from your Memory, alerts and prices. It can also prepare a report or an alert here. You say yes before anything is saved." />
    {error && <p className="hub-note" role="alert">{error}</p>}
    <div className="hub-columns">
      <div>
        <h3 className="hub-numbered"><b aria-hidden="true">1</b>Choose your AI app</h3>
        <div className="hub-agent-apps" role="radiogroup" aria-label="Your AI app">{AGENT_APPS.map(id => { const entry = data?.apps.find(item => item.app === id); return <button key={id} type="button" role="radio" aria-checked={app === id} onClick={() => { setApp(id); setNote(''); setError(''); }}><AppMark app={id} /><strong>{AGENT_APP_NAME[id]}</strong><small>{entry?.added ? entry.lastUsedAt ? 'In use' : 'Not used yet' : entry && !entry.installed ? 'Not found here' : ''}</small></button>; })}</div>
        <h3 className="hub-numbered"><b aria-hidden="true">2</b>Choose what it may do</h3>
        <RowList label={`What ${name} may do`}>{MAY.map(([key, title, text]) => <SwitchRow key={key} title={title} text={text} checked={may[key]} disabled={busy} onChange={next => change({ [key]: next })} />)}</RowList>
        <h3 className="hub-numbered"><b aria-hidden="true">3</b>{state?.added ? `Use it in ${name}` : `Add it to ${name}`}</h3>
        <div className="ge-card hub-add">
          <strong>{state?.added ? state.lastUsedAt ? `${name} used God’s Eye ${usedWords}` : `Now ask something in ${name}` : `${name} gets one line in its settings`}</strong>
          <p>{state?.added ? state.lastUsedAt ? 'Each search and each draft is in the list on this page.' : `${again} Then ask one of the questions on this page.`
            : `God’s Eye writes it for you and tests the link. ${state?.types ? `Then type ${state.types} in a terminal window.` : `Then close ${name} and open it again.`}`}{state && !state.installed && !state.added ? ` ${name} was not found on this computer.` : ''}</p>
          {ABOUT[app] && <p>{ABOUT[app]}</p>}
          <div className="ge-step-actions">{state?.added ? <>
              {state.opens && <button type="button" className="ge-btn ge-btn-primary" disabled={busy} onClick={() => void open()}>Open {name}</button>}
              <button type="button" className="ge-btn" disabled={busy} onClick={() => void check()}>{busy ? 'Testing…' : 'Test the link'}</button>
              <button type="button" className="ge-btn ge-btn-danger" disabled={busy} onClick={() => void remove()}>Take it out</button></>
            : <><button type="button" className="ge-btn ge-btn-primary" disabled={busy || !data || !(may.read || may.prepare || may.send)} onClick={() => void add(true)}>{busy ? 'Adding…' : `Add to ${name}`}</button>
              <button type="button" className="ge-btn" disabled={busy || !data} onClick={() => void add(false)}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{copied ? 'Copied' : 'Copy the setting'}</button></>}</div>
          {note && <p role="status">{note}</p>}
        </div>
      </div>
      <aside>
        <SectionHead title={`What you can ask in ${name}`} />
        <ul className="ge-card hub-asks" aria-label={`What you can ask in ${name}`}>{ASK.filter(([need]) => may[need]).slice(0, 4).map(([, text]) => <li key={text}><p>{text}</p><button type="button" className="ge-btn ge-btn-small" aria-label={`Copy: ${text}`} onClick={() => void copy(text)}>{asked === text ? 'Copied' : 'Copy'}</button></li>)}</ul>
        <SectionHead title="What agents did">{data?.apps.some(entry => entry.added) && <button type="button" className="hub-link" onClick={() => void stopAll()}>Stop all</button>}</SectionHead>
        {data?.activity.length ? <ul className="ge-card hub-log" aria-label="What agents did">{data.activity.slice(0, 20).map(entry => <li key={entry.id}><span aria-hidden="true">{markOf(entry.app) ? <AppMark app={markOf(entry.app)} /> : null}</span><p>{entry.text.startsWith(entry.app) ? <><b>{entry.app}</b>{entry.text.slice(entry.app.length)}</> : entry.text}{entry.waits && approvals && <>. <button type="button" className="hub-link" onClick={() => approvals.open()}>Review it</button></>}</p><time dateTime={entry.at}>{shortTime(entry.at)}</time></li>)}</ul>
          : <div className="ge-card hub-empty"><p>{data ? 'Nothing yet. Each search and each draft of another app shows here.' : 'Opening the list…'}</p></div>}
        <p className="hub-small">The other app can work with God’s Eye only while God’s Eye is open.</p>
        <button type="button" className="hub-link hub-small" onClick={() => setMore(true)}>Keys and details</button>
      </aside>
    </div>
  </div></section>;
}
