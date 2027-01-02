import ReadProblem from '../../../shared/ui/ReadProblem';
import { useEffect, useMemo, useState } from 'react';
import { Bot, Check, Clock, ExternalLink, FileText, Layers, Mail, MessageSquareText, RotateCcw, Search, Send, Table2, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { IMPORTANCE_WORDS } from '../shared/alertRanking';
import { ALERT_AGENT_LABEL, type Alert, type AlertAction, type AlertAgent, type AlertChannel, type AlertRule } from '../shared/alertTypes';
import { alertsApi, askGrok, draftReport, emailDraft, handOffToAgent, handToGrokBot, hasCoverage, openInCoverageLens, openSourceInReader } from '../runtime/alertsClient';
import { useGrokBotConnection } from '../../external-apps/runtime/grokBot';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { actionWords, alertExcerpt, alertOrigin, accountOf, evidenceOf, inboxTier, validPublication, clockTime, publisherWords, relativeTime, reportGroups, standsOn } from './alertFormat';
import { isPost } from '../shared/firstReports';
import { FirstLead, XGlyph } from './FirstReportsRule';
import PublisherMark from '../../global-feed/ui/PublisherMark';
import StoryPhoto from '../../global-feed/ui/StoryPhoto';
import type { Article } from '../../../store/useNewsStore';
import { DATASET_HEALTH_LABEL } from '../shared/alertTypes';
import { datasetChannelRefusal, datasetRowsWord } from '../shared/datasetAlertText';
import { localAlertRefusal } from '../shared/alertTypes';
import { openAlerts } from '../runtime/alertSignals';
import { DatasetRowItem } from './DatasetRowItem';
import { ReportArrivals, ScoreLine, ScoreReason } from './AlertVisuals';

/** One alert: why it was raised, the reports it stands on, the decisions and where it went (7 Dec 2026). Every button
 * acts at once and says what it did; nothing is sent to anyone without the operator pressing it, except the webhook
 * targets the operator set up to receive this rule's alerts. */
type OpenWindow = (type: string, title: string, data?: unknown, size?: { width: number; height: number }) => unknown;
type Props = { alert: Alert; rule: AlertRule | null; channels: AlertChannel[]; openWindow: OpenWindow };

const SNOOZES: Array<[string, () => Date]> = [
  ['1 hour', () => new Date(Date.now() + 3_600_000)],
  ['4 hours', () => new Date(Date.now() + 4 * 3_600_000)],
  ['Tomorrow, 8:00', () => { const date = new Date(); date.setDate(date.getDate() + 1); date.setHours(8, 0, 0, 0); return date; }],
];
const OUTCOME_WORDS: Record<string, string> = { sent: 'sent', done: 'done', queued: 'ready for one click', failed: 'failed' };

/** The picture of the newest report that has one. It is asked for once per alert while the app runs; an alert with no
 * picture keeps its words at full width. */
const photos = new Map<string, Article | null>();
function usePhoto(alert: Alert): Article | null {
  const [photo, setPhoto] = useState<{ id: string; article: Article | null } | null>(null);
  useEffect(() => {
    if (alert.dataset || !alert.sources.length || photos.has(alert.id)) return undefined;
    const lifetime = new AbortController();
    void alertsApi.photo(alert.id, lifetime.signal).then(article => {
      if (photos.size > 60) photos.delete(photos.keys().next().value!);
      photos.set(alert.id, article); setPhoto({ id: alert.id, article });
    }, () => undefined);
    return () => lifetime.abort();
  }, [alert.id, alert.dataset, alert.sources.length]);
  return photos.get(alert.id) ?? (photo?.id === alert.id ? photo.article : null);
}

export default function AlertDetail({ alert, rule, channels, openWindow }: Props) {
  const [history, setHistory] = useState<AlertAction[] | null>(null), [historyUnread, setHistoryUnread] = useState(false), [historyTry, setHistoryTry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string; place: 'decide' | 'send' } | null>(null);
  const [snoozing, setSnoozing] = useState(false);

  useEffect(() => { setNote(null); setSnoozing(false); setHistory(null); setHistoryUnread(false); }, [alert.id]);
  // The history is read when the alert opens and after each change of it; opening an unread alert marks it read.
  useEffect(() => {
    let stale = false;
    void alertsApi.item(alert.id).then(detail => { if (!stale) { setHistory(detail.history); setHistoryUnread(false); } }).catch(() => { if (!stale) setHistoryUnread(true); });
    return () => { stale = true; };
  }, [alert.id, alert.updatedAt, alert.deliveries.length, alert.state, alert.feedback, historyTry]);
  useEffect(() => { if (!alert.seen) void alertsApi.act(alert.id, 'seen').catch(() => undefined); }, [alert.id, alert.seen]);

  const grokBot = useGrokBotConnection();
  const owner = useOwnerWindow();
  // A result is shown beside the buttons that caused it: a decision at the top, a delivery in Send or hand off.
  const run = async (work: () => Promise<string | void>, done?: string, place: 'decide' | 'send' = 'send') => {
    setBusy(true); setNote(null);
    try { const text = await work(); setNote({ kind: 'ok', text: text || done || 'Done.', place }); }
    catch (error) { setNote({ kind: 'error', text: error instanceof Error ? error.message : 'That did not work.', place }); }
    finally { setBusy(false); }
  };
  const decide = (action: 'handled' | 'reopened' | 'important' | 'not-important' | 'dismissed', done: string) => void run(() => alertsApi.act(alert.id, action).then(() => undefined), done, 'decide');
  const noteLine = (place: 'decide' | 'send') => note?.place === place && <p className={note.kind === 'error' ? 'alerts-error' : 'alerts-status'} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>;
  const record = (channelId: string, detail: string) => alertsApi.delivered(alert.id, channelId, 'done', detail).then(() => undefined);
  const agent = (engine: AlertAgent) => run(async () => {
    handOffToAgent(alert, engine, rule, openWindow);
    await record(engine, `opened in ${ALERT_AGENT_LABEL[engine]}`);
    return `${ALERT_AGENT_LABEL[engine]} opened with the alert's brief in its message box. Nothing was sent.`;
  });
  // An alert on a private dataset goes to no model; one kept on this computer also goes to no webhook or email.
  const data = alert.dataset;
  const local = localAlertRefusal(alert);
  const allowed = (kind: AlertChannel['kind']) => !local && !datasetChannelRefusal(data?.sensitivity, kind);
  const webhooks = allowed('webhook') ? channels.filter(channel => channel.kind === 'webhook') : [];
  const emails = allowed('email') ? channels.filter(channel => channel.kind === 'email') : [];
  const agents = allowed('agent');
  const extraAgents = agents ? channels.filter(channel => channel.kind === 'agent' && !channel.builtIn && channel.engine) : [];
  const openDataset = () => { if (data) openWindow('analytics', 'Analytics', { datasetId: data.datasetId, datasetOpen: Date.now() }); };
  const photo = usePhoto(alert), evidence = useMemo(() => evidenceOf(alert.sources), [alert.sources]);
  const social = evidence.posts.length > 0;
  const byline = evidence.posts.find(source => source.title === alert.title);
  const title = social ? alertExcerpt(alert.title) : alert.title;
  const groups = useMemo(() => reportGroups(evidence.listed), [evidence]);
  const queued = local ? [] : alert.deliveries.filter(item => item.outcome === 'queued');
  const channelLabel = (channelId: string) => channels.find(channel => channel.id === channelId)?.label || 'A removed target';

  return <article className="alerts-detail" data-social={social || undefined} aria-label={title}>
    <header className="alerts-detail-head ge-card" data-photo={photo ? true : undefined}>
      <div className="alerts-detail-words">
        <p className="alerts-detail-kicker"><b data-tier={alert.tier}>{inboxTier[alert.tier]}</b><span>{alertOrigin(alert)}</span></p>
        <h2>{title}</h2>
        {byline && <p className="alerts-muted">Excerpt from <a className="alerts-original" href={byline.url} target="_blank" rel="noopener noreferrer">{accountOf(byline)} <ExternalLink size={12} /></a></p>}
        <p className="alerts-muted">{alert.desk ? `${alert.desk.provider} · observed ${clockTime(alert.desk.observedAt)}` : data ? `${data.name}, version ${data.revision}${data.rows.length ? ` · ${datasetRowsWord(data.rows.length)}` : ''}` : standsOn(alert)}{social && ` · ${evidence.accounts.length} account${evidence.accounts.length === 1 ? '' : 's'}`}</p>
        <p className="alerts-muted">Alert created {clockTime(alert.createdAt)}{clockTime(alert.updatedAt) !== clockTime(alert.createdAt) ? ` · Updated ${clockTime(alert.updatedAt)}` : ''}{alert.state !== 'open' ? ` · ${alert.state === 'snoozed' && alert.snoozedUntil ? `snoozed until ${clockTime(alert.snoozedUntil)}` : alert.state}` : ''}{alert.feedback ? ` · ${alert.feedback === 'important' ? 'marked important' : 'marked not important'}` : ''}</p>
      </div>
      {photo && <StoryPhoto article={photo} lead className="alerts-photo" />}
      {social && <FirstLead alert={alert} />}
      <div className="alerts-decide" role="group" aria-label="Decide">
        {hasCoverage(alert) && <button type="button" className="ge-btn ge-btn-primary" aria-label="Open in Coverage Lens" onClick={() => openInCoverageLens(alert, openWindow)}><Layers />Coverage Lens</button>}
        {alert.state === 'open' ? <>
          <button type="button" className={`ge-btn ${hasCoverage(alert) ? '' : 'ge-btn-primary'}`} disabled={busy} onClick={() => decide('handled', 'Marked handled. It stays in the list for 30 days.')}><Check />Handled</button>
          <button type="button" className="ge-btn" disabled={busy} aria-expanded={snoozing} onClick={() => setSnoozing(value => !value)}><Clock />Snooze</button>
        </> : <button type="button" className="ge-btn" disabled={busy} onClick={() => decide('reopened', 'Reopened.')}><RotateCcw />Reopen</button>}
        <span className="alerts-decide-quiet">
          <button type="button" className="ge-btn ge-btn-quiet" disabled={busy} aria-pressed={alert.feedback === 'important'} onClick={() => decide('important', 'Marked important. With meaning search on, new alerts close to this one rank higher.')}><ThumbsUp />More like this</button>
          <button type="button" className="ge-btn ge-btn-quiet" disabled={busy} aria-pressed={alert.feedback === 'not-important'} onClick={() => decide('not-important', 'Marked not important. With meaning search on, new alerts close to this one rank lower.')}><ThumbsDown />Less like this</button>
          {alert.state === 'open' && <button type="button" className="ge-btn ge-btn-quiet" disabled={busy} onClick={() => decide('dismissed', 'Dismissed. It goes to no target again.')}><X />Dismiss</button>}
        </span>
      </div>
      {snoozing && <div className="alerts-actions" role="group" aria-label="Snooze until">
        {SNOOZES.map(([label, until]) => <button key={label} type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => { setSnoozing(false); void run(() => alertsApi.act(alert.id, 'snoozed', { until: until().toISOString() }).then(() => undefined), `Snoozed for ${label.toLowerCase()}. A higher tier opens it again.`, 'decide'); }}>{label}</button>)}
      </div>}
      {noteLine('decide')}
    </header>

    <div className="alerts-detail-cols"><div className="alerts-detail-main">
    <section className="alerts-card ge-card" aria-label="Why it was raised">
      <h3>Why it was raised</h3>
      {!social && !data && <ScoreLine alert={alert} />}
      {alert.signals.length ? <ul className="alerts-reasons">{alert.signals.map(signal => <ScoreReason key={signal.id + signal.text} alert={alert} signal={signal}>{signal.id === 'first-report' && social ? (alert.first ? 'The rule matched public posts with similar wording and timing.' : 'A public post matched the alert rule.') : publisherWords(signal.text, alert.sources)}</ScoreReason>)}</ul>
        : <p className="alerts-muted">{alert.rankingVersion === 'unranked' ? 'A keyword match kept from before alerts were ranked.' : 'A rule matched; no other signal was present.'}</p>}
      {alert.personal && <div className="alerts-for-you">
        <h4>For you</h4>
        <ul className="alerts-reasons">{alert.personal.signals.map(signal => <ScoreReason key={signal.id + signal.text} alert={alert} signal={signal}>{signal.text}</ScoreReason>)}</ul>
      </div>}
      {alert.judgement && <div className="alerts-for-you">
        <h4>A model's opinion: {IMPORTANCE_WORDS[alert.judgement.importance]}</h4>
        <p>{alert.judgement.reason}</p>
        <p className="alerts-note">It matters to: {alert.judgement.matters}. Confidence: {alert.judgement.confidence}. {alert.judgement.report ? `It rests on “${alert.judgement.report.title}” (${alert.judgement.report.publisher}).` : 'It names no report that supports it, so it cannot raise the alert.'} {alert.judgement.model}, {relativeTime(alert.judgement.at)}. An opinion is not evidence.</p>
      </div>}
      <p className="alerts-note">{social ? 'Priority is assigned by alert rules. Check the original posts for attribution and context.' : alert.desk ? 'This alert arose from your desk condition and its observed source data.' : data ? 'A data rule compares the figures the dataset holds; the app read them, no model. It does not check that the source is right.' : 'The points add up to the score: more independent sources, a faster spread, primary documents, filings, your keywords, and what you follow, hold, investigate and decided before. The score puts alerts in order. It is not a probability, and it does not check that a report is true.'}</p>
    </section>

    {alert.desk ? <section className="alerts-card ge-card" aria-label="Desk evidence"><h3>Source observation</h3>
      <p>{alert.desk.reason}</p><p className="alerts-note">{alert.desk.provider} · {clockTime(alert.desk.observedAt)}</p>
      <div className="alerts-actions"><button type="button" className="ge-btn" onClick={()=>openAlerts(alert.desk?.desk==='sports'?{sportsRule:{ruleId:alert.ruleId||undefined}}:{marketRule:{ruleId:alert.ruleId||undefined}})}>Edit rule</button>
      {alert.desk.symbol&&<button type="button" className="ge-btn" onClick={()=>openWindow('alco','Stock Desk',{investigationContext:{kind:'market',title:alert.desk!.symbol,symbol:alert.desk!.symbol}})}>Open Stock Desk</button>}
      {alert.desk.objectId&&<button type="button" className="ge-btn" onClick={()=>openWindow('files','Unified Files',{objectId:alert.desk!.objectId})}>Open source record</button>}
      {alert.memory?.objectId&&<button type="button" className="ge-btn" onClick={()=>openWindow('files','Unified Files',{objectId:alert.memory!.objectId})}>Open retained alert</button>}</div></section>
    : data ? <section className="alerts-card ge-card" aria-label={data.event ? 'Dataset' : 'Rows'}>
      <h3>{data.event ? 'Dataset' : 'Rows'}</h3>
      {data.event && <p>{DATASET_HEALTH_LABEL[data.event]}{data.detail ? `: ${data.detail}` : '.'}</p>}
      {data.rows.length > 0 && <ul className="alerts-reasons">{data.rows.map(row => <DatasetRowItem key={row.key} row={row} column={data.column} days={data.days} />)}</ul>}
      <div className="alerts-actions"><button type="button" className="ge-btn" onClick={openDataset}><Table2 />Open {data.name} in Analytics</button></div>
      <p className="alerts-note">{data.event ? 'Analytics shows each version, its checks and what waits for review.'
        : data.edition ? `The figures in ${data.edition.name} ${data.group ?? ''} that differ from the report before, each with both values (version ${data.revision} of the dataset).`
        : `The rows of version ${data.revision} that met the rule, newest first; later versions join this alert for 72 hours.`}</p>
    </section> : <section className="alerts-card ge-card" aria-label={social ? 'Posts and reports' : 'Reports'}>
      <h3>{social ? 'Posts and reports' : 'Reports'}</h3>
      {alert.situationMatches?.map(match => <p className="alerts-note" key={[match.ruleId, match.revision, match.place.revisionId].join(':')}>
        {match.ruleName} · {match.place.label}{match.terms.length ? ' · ' + match.terms.join(', ') : ''} · {match.place.revisionId}
      </p>)}
      {!social && <ReportArrivals alert={alert} onOpen={source => openSourceInReader(source, openWindow)} />}
      {social && <p className="alerts-note">Post excerpts are listed separately. Select one to open the original.</p>}
      <ol className="alerts-sources">{groups.map(group => <li key={group.sources[0].articleId}>
        <button type="button" className="alerts-source-title" onClick={() => openSourceInReader(group.sources[0], openWindow)}>{group.title}</button>
        {group.sources.length > 1 && <p className="alerts-note">{group.sources.length} {group.sources.every(isPost) ? 'posts have' : group.sources.some(isPost) ? 'posts and reports have' : 'publishers printed'} this headline, or nearly the same words.</p>}
        <ul className="alerts-prints" data-many={group.sources.length > 1 || undefined}>{group.sources.map(source => <li key={source.articleId}>
          <button type="button" title={isPost(source) ? 'Open source post' : `Read ${source.title}`} aria-label={isPost(source) ? `Open the post of ${source.publisher}` : `Read it in ${source.publisher}`} onClick={() => openSourceInReader(source, openWindow)}>{source.articleId.startsWith('bluesky:') ? <MessageSquareText size={15} /> : isPost(source) ? <XGlyph size={15} /> : <PublisherMark article={{ source: source.publisher, link: source.url }} missing="none" />}<strong>{source.publisher}</strong><small className="ge-figure">{validPublication(source) ? (isPost(source) ? 'Posted ' : 'Published ') + clockTime(source.publishedAt!) : 'Received ' + clockTime(source.addedAt)}</small></button>
          {!isPost(source) && <a className="alerts-link" href={source.url} target="_blank" rel="noopener noreferrer" aria-label={`Publisher page, ${source.publisher}`} title="Open the publisher's page"><ExternalLink /></a>}
        </li>)}</ul>
        {group.sources.map(source => source.situation && source.situation.place.revisionId === source.revisionId
          ? <p className="alerts-note" key={source.articleId}>{source.publisher} mentions {source.situation.place.label} · {source.situation.place.precision}. The event may have happened elsewhere.</p> : null)}
        {[...new Set(group.sources.flatMap(source => source.terms))].length > 0 && <p className="alerts-note">Matched {[...new Set(group.sources.flatMap(source => source.terms))].join(', ')}</p>}
      </li>)}</ol>
      {alert.sourceCount > alert.sources.length && <p className="alerts-note">{alert.sourceCount - alert.sources.length} additional records are outside the retained list. Counts above cover listed evidence only.</p>}
    </section>}
    </div>

    <div className="alerts-detail-side">
    <section className="alerts-card ge-card" aria-label="Send or hand off">
      <h3>Send or hand off</h3>
      {local && <p className="alerts-note">{local}</p>}
      <div className="alerts-hand">
        {agents && <>
          <div role="group" aria-label="Research it"><h4>Research it</h4>
            <button type="button" className="ge-btn" disabled={busy} onClick={() => void agent('intel-search')}><Search />Research in Intel Search</button>
            <button type="button" className="ge-btn" disabled={busy} onClick={() => void agent('codex')}><Bot />Hand off to Codex</button>
            <button type="button" className="ge-btn" disabled={busy} onClick={() => void agent('opencode')}><Bot />Hand off to OpenCode</button>
            {extraAgents.map(channel => <button key={channel.id} type="button" className="ge-btn" disabled={busy} onClick={() => void agent(channel.engine!)}><Bot />{channel.label}</button>)}
            <button type="button" className="ge-btn" disabled={busy} onClick={() => void run(async () => { const text = await askGrok(alert); await record('grok', 'opened in Grok'); return text; })}><MessageSquareText />Ask Grok</button>
            {grokBot && <button type="button" className="ge-btn" disabled={busy} onClick={() => void run(async () => { const text = handToGrokBot(alert, rule, owner); await record('grok', 'opened in Grok Bot'); return text; })}><Bot />Hand to Grok Bot</button>}
          </div>
          <div role="group" aria-label="Write about it"><h4>Write about it</h4>
            <button type="button" className="ge-btn" disabled={busy} onClick={() => { draftReport(alert, openWindow); setNote({ kind: 'ok', text: 'Report Studio opened with this alert as its source. Nothing runs until you start it.', place: 'send' }); }}><FileText />Draft a report</button>
          </div>
        </>}
        {data && !agents && <button type="button" className="ge-btn" onClick={openDataset}><Table2 />Open in Analytics</button>}
        {emails.length + webhooks.length > 0 && <div role="group" aria-label="Send it"><h4>Send it</h4>
          {emails.map(channel => <button key={channel.id} type="button" className="ge-btn" disabled={busy} onClick={() => void run(async () => { const text = await emailDraft(alert, channel); await record(channel.id, 'email draft proposed'); return text; })}><Mail />Email draft to {channel.label}</button>)}
          {webhooks.map(channel => <button key={channel.id} type="button" className="ge-btn" disabled={busy} onClick={() => void run(async () => {
            const next = await alertsApi.deliver(alert.id, channel.id);
            const outcome = next.alert.deliveries.find(item => item.channelId === channel.id);
            if (outcome?.outcome === 'failed') throw Error(`${channel.label}: ${outcome.detail || 'the message was not accepted'}.`);
            return `Sent to ${channel.label}.`;
          })}><Send />Send to {channel.label}</button>)}
        </div>}
      </div>
      {noteLine('send')}
      {data && data.sensitivity !== 'normal' && <p className="alerts-note">{data.sensitivity === 'private' ? 'This dataset is kept from models, so its alert goes to no agent and no report draft.' : 'This dataset stays on this computer, so its alert stays in the app and the daily digest.'}</p>}
      {!local && !webhooks.length && !emails.length && data?.sensitivity !== 'local_only' && <p className="alerts-note">Add a webhook (Discord, Slack, Telegram, ntfy phone push) or an email target in Delivery to send alerts there.</p>}
      {queued.length > 0 && <p className="alerts-note">Ready for one click: {queued.map(item => channelLabel(item.channelId)).join(', ')}.</p>}
    </section>

    {alert.deliveries.length > 0 && <section className="alerts-card ge-card" aria-label="Deliveries">
      <h3>Deliveries</h3>
      <ul className="alerts-history">{alert.deliveries.map((item, index) => <li key={item.channelId + item.at + index}><span>{channelLabel(item.channelId)}: {OUTCOME_WORDS[item.outcome] || item.outcome}{item.detail ? `, ${item.detail}` : ''}</span><small>{clockTime(item.at)}</small></li>)}</ul>
    </section>}

    <section className="alerts-card ge-card" aria-label="History">
      <h3>History</h3>
      {historyUnread ? <ReadProblem onRetry={() => setHistoryTry(count => count + 1)}>The history could not be read.</ReadProblem> : !history && <p className="alerts-note" role="status">Reading the history…</p>}
      <ul className="alerts-history">{(history || []).map(item => <li key={item.id}><span>{item.actor === 'operator' ? 'You' : item.actor === 'agent' ? 'An agent' : 'God\'s Eye'} {actionWords(item.action)}{item.detail ? `: ${item.detail}` : ''}</span><small>{clockTime(item.at)}</small></li>)}</ul>
      <p className="alerts-note">{alert.tier === 'log' ? 'Log entries stay in this list only.' : alert.memory ? `Unified Memory has Alert revision ${alert.memory.revision}, linked to its evidence. Open the saved record to check that retained version.` : local ? 'This alert stays in the local list. A linked Memory copy needs current sources with permission for Alerts.' : 'Written to Unified Memory as an Alert record within 20 seconds of a change.'}</p>
    </section>
    </div></div>
  </article>;
}
