import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Eye, FileText, Plus, RefreshCw } from 'lucide-react';
import { RowList, SectionHead, SwitchRow } from '../../../../shared/ui/hubParts';
import { HUB_APP_NAME, type HubAppState, type HubGroup, type HubLinkCard, type HubMessage, type HubMessages, type HubPlace, type HubRoute } from '../../shared/hub';
import { hubRequest, hubState, markHubRead, openHubStory, useHub } from '../../runtime/hub';
import { initialsOf, PersonMark, toneOf } from './marks';
import Reply, { useInterruptedReply } from './Reply';
import './hub.css';

export type ChatApp = 'discord' | 'telegram' | 'slack';
const CAN_NOT: Record<ChatApp, string> = {
  discord: 'Discord lets a bot read servers where it was added, and messages sent to the bot. It lets no app read your private messages with other people.',
  telegram: 'Telegram lets a bot read chats with the bot and groups it was added to. It lets no app read your other chats.',
  slack: 'Slack shows this app the channels it was invited to, and messages sent to it.',
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const place = (item: HubPlace) => item.kind === 'channel' ? `#${item.name}` : item.name;

/** The words of a message with its web links as links. It is other people's text: shown as text, never as page code. */
function Words({ text }: { text: string }) {
  return <p>{text.split(/(https?:\/\/[^\s<>"'`|]+)/g).map((part, index) => /^https?:\/\//.test(part) && URL.canParse(part) ? <a key={index} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : <Fragment key={index}>{part}</Fragment>)}</p>;
}
function Story({ card }: { card: HubLinkCard }) {
  const inside = <>{card.imageUrl && <img src={card.imageUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}<span><strong>{card.title}</strong><small>{card.objectId ? `Saved in your Memory${card.publisher ? `, ${card.publisher}` : ''}` : card.publisher || (URL.canParse(card.url) ? new URL(card.url).hostname.replace(/^www\./, '') : '')}</small></span></>;
  return card.objectId ? <button type="button" className="hub-story" onClick={() => openHubStory(card)}>{inside}</button> : <a className="hub-story" href={card.url} target="_blank" rel="noopener noreferrer">{inside}</a>;
}
function Message({ message }: { message: HubMessage }) {
  return <li className="hub-message" data-mine={message.from.bot === 'mine' || undefined}>{message.from.bot === 'mine' ? <span className="hub-person" aria-hidden="true"><span className="hub-alert-mark"><Eye size={18} strokeWidth={1.6} /></span></span> : <PersonMark person={message.from} />}
    <div><p className="hub-message-head"><strong>{message.from.name}</strong><time dateTime={message.at}>{message.from.bot === 'mine' ? 'your bot, ' : ''}{clock(message.at)}</time></p>
      {message.replyTo && <p className="hub-message-quote">{message.replyTo.name}: {message.replyTo.text}</p>}
      {message.text && <Words text={message.text} />}
      {message.images.length > 0 && <div className="hub-message-images">{message.images.slice(0, 4).map(image => <a key={image.url} href={image.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${image.name || 'the picture'}`}><img src={image.url} alt={image.name || 'Picture in the message'} loading="lazy" decoding="async" referrerPolicy="no-referrer" style={image.width && image.height ? { aspectRatio: `${image.width} / ${image.height}` } : undefined} /></a>)}</div>}
      {message.files.map((file, index) => <p key={index} className="hub-message-file"><FileText size={15} strokeWidth={1.6} aria-hidden="true" />{file.url ? <a href={file.url} target="_blank" rel="noopener noreferrer">{file.name}</a> : file.name}</p>)}
      {message.cards.map(card => <Story key={card.url} card={card} />)}
      {message.reactions.length > 0 && <p className="hub-message-marks">{message.reactions.map(entry => <span key={entry.label}>{entry.label} {entry.count}</span>)}</p>}
    </div></li>;
}

/** Discord, Telegram and Slack through the person's own bot (the approved Discord drawing). The list follows the app's
 * one event stream; a message is sent only by the person's press. */
export default function ChatPage({ app, active, chat, onConnect }: { app: ChatApp; active: boolean; chat?: string; onConnect(): void }) {
  const { notice, recover } = useInterruptedReply();
  const hub = useHub(active), state = hubState(hub.states, app) as HubAppState | undefined, connected = state?.connected === true;
  const [groups, setGroups] = useState<HubGroup[] | null>(null), [placeId, setPlaceId] = useState<string | null>(() => { try { return localStorage.getItem(`ge.hub.${app}.place`); } catch { return null; } });
  const [readState, setRead] = useState<HubMessages | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false), [older, setOlder] = useState(false);
  const end = useRef<HTMLDivElement | null>(null), current = useRef(placeId), currentOwner = useRef(state?.owner), groupsOwner = useRef<string | undefined>(undefined);
  currentOwner.current = state?.owner;
  const readOwner = useRef<string | undefined>(undefined);
  const ownedGroups = groupsOwner.current === state?.owner ? groups : null;
  useEffect(() => { if (chat) setPlaceId(chat); }, [chat]);
  const loadGroups = useCallback((signal?: AbortSignal) => hubRequest<{ groups: HubGroup[]; owner: string }>(`places/${app}?owner=${state?.owner}`, undefined, signal).then(answer => { if (!signal?.aborted && currentOwner.current === state?.owner && answer.owner === state?.owner) { groupsOwner.current = state?.owner; setGroups(answer.groups); setError(''); } }, reason => { if (!signal?.aborted && currentOwner.current === state?.owner) { setGroups(list => list || []); setError(reason instanceof Error ? reason.message : 'It did not open.'); } }), [app, state?.owner]);
  useEffect(() => { if (!active || !connected || !state?.owner) return undefined; const run = new AbortController(); void loadGroups(run.signal); return () => run.abort(); }, [active, connected, loadGroups, state?.status, state?.owner]);
  const places = useMemo(() => (ownedGroups || []).flatMap(group => group.places), [ownedGroups]);
  const selected = places.find(entry => entry.id === placeId) || places[0], group = ownedGroups?.find(entry => entry.places.some(item => item.id === selected?.id));
  const selectedId = selected?.id || null;
  const read = readOwner.current === state?.owner && readState?.place.id === selectedId ? readState : null;
  current.current = selectedId;
  const load = useCallback(async (id: string, signal?: AbortSignal) => {
    try { const answer = await hubRequest<HubMessages>(`messages/${app}/${encodeURIComponent(id)}?owner=${state?.owner}`, undefined, signal); if (!signal?.aborted && currentOwner.current === state?.owner && current.current === id) { const previousOwner = readOwner.current; readOwner.current = state?.owner; setRead(before => previousOwner === state?.owner && before?.place.id === id ? { ...answer, earlier: before.earlier && before.messages.length > answer.messages.length ? before.earlier : answer.earlier, messages: joined(before.messages, answer.messages) } : answer); setError(''); } }
    catch (reason) { if (!signal?.aborted && currentOwner.current === state?.owner && current.current === id) setError(reason instanceof Error ? reason.message : 'The messages did not open.'); }
  }, [app, state?.owner]);
  useEffect(() => {
    if (!active || !connected || !selectedId) return undefined;
    const run = new AbortController();
    setLoading(true); setRead(before => readOwner.current === state?.owner && before?.place.id === selectedId ? before : null);
    try { localStorage.setItem(`ge.hub.${app}.place`, selectedId); } catch { /* A place to come back to, only. */ }
    void load(selectedId, run.signal).finally(() => { if (!run.signal.aborted) { setLoading(false); end.current?.scrollIntoView({ block: 'nearest' }); } });
    void markHubRead({ app, place: selectedId, owner: groupsOwner.current }).then(() => { if (!run.signal.aborted) setGroups(list => list && list.map(entry => ({ ...entry, places: entry.places.map(item => item.id === selectedId ? { ...item, unread: 0 } : item), unread: entry.places.reduce((sum, item) => sum + (item.id === selectedId ? 0 : item.unread), 0) }))); }, () => undefined);
    return () => run.abort();
  }, [active, app, connected, load, selectedId]);
  useEffect(() => {
    if (!active) return undefined;
    const hear = (event: Event) => { const detail = (event as CustomEvent<{ app: string; place: string }>).detail; if (detail?.app === app && detail.place === current.current) void load(detail.place); };
    window.addEventListener('gods-eye:hub-place', hear);
    return () => window.removeEventListener('gods-eye:hub-place', hear);
  }, [active, app, load]);
  const earlier = async () => {
    if (!read?.messages.length || !selectedId) return;
    setOlder(true);
    const expected = groupsOwner.current;
    try { const answer = await hubRequest<HubMessages>(`messages/${app}/${encodeURIComponent(selectedId)}?owner=${expected}&before=${encodeURIComponent(read.messages[0].id)}`); if (expected !== currentOwner.current || current.current !== selectedId) return; setRead(before => before && before.place.id === selectedId ? { ...before, earlier: answer.earlier, messages: joined(answer.messages, before.messages) } : before); }
    catch (reason) { if (expected === currentOwner.current && current.current === selectedId) setError(reason instanceof Error ? reason.message : 'The older messages did not open.'); }
    finally { setOlder(false); }
  };
  const setRoute = async (part: Partial<HubRoute>) => {
    if (!selected) return;
    const id = selected.id, before = selected.route, next = { ...before, ...part };
    const expected = groupsOwner.current;
    if (!expected || expected !== currentOwner.current) return;
    const put = (route: HubRoute) => { if (expected === currentOwner.current) setGroups(list => list && list.map(entry => ({ ...entry, places: entry.places.map(item => item.id === id ? { ...item, route } : item) }))); };
    put(next);
    try { const saved = await hubRequest<{ route: HubRoute }>(`route/${app}/${encodeURIComponent(id)}`, { ...next, owner: expected }); if (expected !== currentOwner.current) return; put(saved.route); setError(''); } catch (reason) { if (expected !== currentOwner.current) return; put(before); setError(reason instanceof Error ? reason.message : 'The choice was not saved.'); }
  };
  const name = HUB_APP_NAME[app], servers = (ownedGroups || []).filter(entry => entry.id !== 'directs'), directs = (ownedGroups || []).find(entry => entry.id === 'directs');
  if (hub.states && !connected) return <section className="ge-hub hub-scroll" aria-label={name}><div className="ge-hub-page"><div className="ge-card hub-empty hub-empty-tall">{notice}<strong>Connect {name}</strong><p>{CAN_NOT[app]}</p><button type="button" className="ge-btn ge-btn-primary" onClick={onConnect}>Show me the steps</button></div></div></section>;
  const open = (entry: HubGroup) => { const target = entry.places.find(item => item.unread) || entry.places[0]; if (target) setPlaceId(target.id); };
  const lone = servers.length === 1 && app !== 'discord';
  let lastDay = '';
  return <section className="ge-hub hub-scroll" aria-label={name}><div className="ge-hub-page hub-chat" data-wide="">
    <div className="hub-servers">
      {!lone && servers.map(entry => <button key={entry.id} type="button" className="hub-server" aria-pressed={group?.id === entry.id} aria-label={`${entry.name}${entry.unread ? `, ${entry.unread} new` : ''}`} title={entry.name} style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${toneOf(entry.id)} 84%, #fff), ${toneOf(entry.id)})` }} onClick={() => open(entry)}>{entry.iconUrl ? <img src={entry.iconUrl} alt="" referrerPolicy="no-referrer" /> : initialsOf(entry.name)}{entry.unread > 0 && <i>{entry.unread > 99 ? '99' : entry.unread}</i>}</button>)}
      {lone && <button type="button" className="ge-tab" aria-pressed={group?.id === servers[0].id} onClick={() => open(servers[0])}>{servers[0].name}{servers[0].unread ? ` ${servers[0].unread}` : ''}</button>}
      {app === 'discord' && state?.inviteUrl && <a className="hub-server hub-server-add" href={state.inviteUrl} target="_blank" rel="noopener noreferrer" aria-label="Add your bot to another server" title="Add your bot to another server"><Plus size={20} strokeWidth={1.6} aria-hidden="true" /></a>}
      {directs && <button type="button" className="ge-tab hub-directs" aria-pressed={group?.id === 'directs'} onClick={() => open(directs)}>{directs.name}{directs.unread > 0 && <i>{directs.unread}</i>}</button>}
    </div>
    {notice}
    {state?.problem && <p className="hub-note" role="alert">{state.problem}</p>}
    {selected ? <>
      <header className="hub-place"><h2>{selected.kind === 'channel' ? '# ' : ''}{selected.name}</h2>{selected.topic && <p>{selected.topic}</p>}</header>
      {group && group.places.length > 1 && <div className="ge-tabs hub-tabs" role="tablist" aria-label={`${group.name}: channels`}>{group.places.map(item => <button key={item.id} type="button" role="tab" aria-selected={item.id === selected.id} className="ge-tab" onClick={() => setPlaceId(item.id)}>{item.name}{item.unread ? ` ${item.unread}` : ''}</button>)}</div>}
      <div className="hub-columns">
        <div>
          <ul className="ge-card hub-messages" aria-label={`Messages in ${place(selected)}`}>
            {read?.earlier && <li className="hub-messages-earlier"><button type="button" className="ge-btn ge-btn-small" disabled={older} onClick={() => void earlier()}>{older ? 'Opening…' : 'Older messages'}</button></li>}
            {read?.messages.map(message => { const date = day(message.at), start = date !== lastDay; lastDay = date; return <Fragment key={message.id}>{start && <li className="hub-messages-day">{date}</li>}<Message message={message} /></Fragment>; })}
            {read && !read.messages.length && <li className="hub-messages-none">No messages here yet.</li>}
            {!read && <li className="hub-messages-none" role="status">{loading ? 'Opening the messages…' : error || 'Choose a channel.'}</li>}
          </ul>
          {error && read && <p className="hub-trouble" role="alert">{error}</p>}
          <div className="hub-write-dock"><Reply key={`${state?.owner}:${selected.id}`} recover={recover} app={app} place={selected.id} connectionOwner={groupsOwner.current} disabled={!selected.canSend} placeholder={selected.canSend ? selected.kind === 'channel' ? `Message ${place(selected)} as your ${app === 'slack' ? 'app' : 'bot'}…` : `Write to ${selected.name} as your ${app === 'slack' ? 'app' : 'bot'}…` : 'Your bot may only read here'} about={lastFromOthers(read)} onSent={message => { if (currentOwner.current !== state?.owner) return; setRead(before => before && before.place.id === selected.id ? { ...before, messages: joined(before.messages, [message]) } : before); requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'nearest' })); }} /></div>
          <div ref={end} />
        </div>
        <aside><SectionHead title={selected.kind === 'channel' ? 'Where this channel goes' : 'Where this chat goes'} />
          <RowList label="Where it goes">
            <SwitchRow title="Notify me" text={selected.kind === 'channel' ? 'For every new message here. Messages to the bot and mentions follow your Inbox choices.' : 'For every new message here.'} checked={selected.route.notify} onChange={notify => void setRoute({ notify })} />
            <SwitchRow title="Keep in Unified Memory" text="New messages become sources you can search" checked={selected.route.memory} onChange={memory => void setRoute({ memory })} />
            <SwitchRow title="Show links in Global Feed" text="Only posts that share an article" checked={selected.route.feed} onChange={feed => void setRoute({ feed })} />
          </RowList>
          <p className="hub-small">{CAN_NOT[app]}</p></aside>
      </div></>
      : <div className="ge-card hub-empty">{!groups ? <p role="status">Opening {name}…</p> : error ? <><strong>{name} did not open</strong><p role="alert">{error}</p><button type="button" className="ge-btn" onClick={() => { setGroups(null); void loadGroups(); }}><RefreshCw size={15} strokeWidth={1.7} aria-hidden="true" />Try again</button></>
        : <><strong>{app === 'discord' ? 'Add your bot to a server' : app === 'telegram' ? 'Write to your bot once' : 'Invite the app to a channel'}</strong><p>{app === 'discord' ? 'Discord shows the servers you manage. Choose one and press Authorize.' : app === 'telegram' ? 'Open your bot in Telegram and press Start. The chat then shows here.' : 'In Slack, write /invite @God’s Eye in a channel. The channel then shows here.'}</p>
          {(state?.inviteUrl || state?.botUrl) && <a className="ge-btn ge-btn-primary" href={state.inviteUrl || state.botUrl} target="_blank" rel="noopener noreferrer">{app === 'discord' ? 'Choose a server' : 'Open your bot'}<ArrowUpRight size={15} aria-hidden="true" /></a>}
          <button type="button" className="ge-btn" onClick={() => void loadGroups()}>Look again</button></>}</div>}
  </div></section>;
}
/** Two lists of one place, in time order and each message once; the newer copy of a message wins. */
export function joined(older: HubMessage[], newer: HubMessage[]): HubMessage[] {
  const all = new Map([...older, ...newer].map(message => [message.id, message]));
  return [...all.values()].sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
}
const lastFromOthers = (read: HubMessages | null) => { const last = read?.messages.filter(message => message.from.bot !== 'mine' && message.text).pop(); return last && { from: last.from.name, text: last.text }; };
