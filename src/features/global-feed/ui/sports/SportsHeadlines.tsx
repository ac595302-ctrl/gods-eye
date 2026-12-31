import React, { useEffect, useMemo, useRef, useState } from 'react';
import { modelName } from '../../../../shared/modelName';
import { Database } from 'lucide-react';
import ReaderResearchControl from '../../../article-reader/ui/ReaderResearchControl';
import type { ResearchSelection } from '../../../ask-ai/runtime/researchSelection';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import {useSportsVisible} from '../../runtime/sports/useSportsResource';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { useAppStore } from '../../../../store/useAppStore';
import { groupHeadlineStories, teamGame, teamsNamed, type HeadlineStory } from '../../runtime/sports/sportsHeadlines';
import {
    fetchSportsHeadlineMentions, fetchSportsMoves, lookupSportsBriefing, writeSportsBriefing,
    type Match, type SportsAvailabilityItem, type SportsBriefing, type SportsHeadlineMentions, type SportsLeagueRef, type SportsNewsItem, type SportsTeamProfile,
} from '../../runtime/sports/sportsApi';

/** The Sports Desk's Headlines view (owner, 28 Nov 2026: "make headlines richer"; "build it e2e"). Each story once, with
 * every publisher that carried it; the league teams it names, each with its live, next or last game; the people and
 * organisations Unified Memory already holds for the article; the league's newest injuries and roster moves; and a
 * briefing written on request by the model the operator picks in the shared picker (GPT-6 Luna, medium, until they
 * choose another), citing the headlines it rests on and kept in Unified Memory. Opening the view never runs a model. */

type Props = {
    league: SportsLeagueRef;
    articles: SportsNewsItem[];
    matches: Match[];
    teams: SportsTeamProfile[];
    loading: boolean;
    unavailable?:boolean;
    onOpenArticle(article: SportsNewsItem): void;
    onOpenTeam(team: SportsTeamProfile): void;
    onOpenMatch(match: Match): void;
    onOpenAthlete(athlete: { id: string; name: string; position?: string }, team: { id: string; name: string } | null): void;
    /** The For You keyword and league picks, below the stories. */
    after?: React.ReactNode;
};

const DEFAULT_BRIEFING_MODEL: ResearchSelection = { version: 1, engine: 'codex', model: 'gpt-6-luna', effort: 'medium' };
const MODEL_KEY = 'godseye.sportsDesk.briefingModel', SHOWN_KEY = (league: string) => `godseye.sportsDesk.briefingShown.${league}`;
const readLocal = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeLocal = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* per-viewer convenience only */ } };
const savedModel = (): ResearchSelection => { try { const saved = JSON.parse(readLocal(MODEL_KEY) || 'null'); return saved?.engine === 'codex' && saved.model ? saved : DEFAULT_BRIEFING_MODEL; } catch { return DEFAULT_BRIEFING_MODEL; } };
const ago = (value?: string) => {
    const time = Date.parse(value || '');
    if (!time) return '';
    const minutes = Math.round((Date.now() - time) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
    return new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' });
};
const day = (value?: string) => { const time = Date.parse(value || ''); return time ? new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' }) : ''; };
const clock = (value?: string) => { const time = Date.parse(value || ''); return time ? new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''; };
/** A provider note that only repeats the status ("out", "ir") adds nothing beside it. */
const restatesStatus = (item: { text: string; status?: string }) => { const note = item.text.trim().toLowerCase().replace(/[.]$/, ''); return note === (item.status || '').toLowerCase() || /^(ir|out|questionable|doubtful|probable|day-to-day|suspension)$/.test(note); };
const openMemory = (objectId: string, label: string) => useAppStore.getState().openWindow('database', 'UNIFIED MEMORY', { query: label, objectId });

const Logo = ({ src, name, size = 16 }: { src?: string; name: string; size?: number }) => src
    ? <img src={src} alt="" aria-hidden="true" width={size} height={size} loading="lazy" decoding="async" className="shrink-0 object-contain" style={{ width: size, height: size }} onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} />
    : <span aria-hidden="true" className="inline-block shrink-0" style={{ width: size, height: size }} title={name} />;

function StoryTeams({ story, teams, matches, onOpenTeam, onOpenMatch }: { story: HeadlineStory<SportsNewsItem>; teams: SportsTeamProfile[]; matches: Match[]; onOpenTeam: Props['onOpenTeam']; onOpenMatch: Props['onOpenMatch'] }) {
    const named = teamsNamed(`${story.lead.title} ${story.lead.summary || ''}`, teams, 2);
    if (!named.length) return null;
    const shown = new Set<string>();
    return <div className="flex flex-wrap items-center gap-1.5">
        {named.map(team => {
            const found = teamGame(team.id, matches as any);
            // Two named teams playing each other: the game shows once, beside the first.
            const game = found && !shown.has(found.match.id) ? found : null;
            if (game) shown.add(game.match.id);
            return <span key={team.id} className="sports-headline-team">
                <button type="button" onClick={() => onOpenTeam(team)} className="sports-headline-chip" aria-label={`Open ${team.name}`}><Logo src={team.logo} name={team.name} />{team.shortName || team.name}</button>
                {game && <button type="button" onClick={() => onOpenMatch(game.match as Match)} className={`sports-headline-game ${game.phase === 'in' ? 'is-live' : ''}`} title={game.label} aria-label={`Open game: ${game.label}`}>{game.label}</button>}
            </span>;
        })}
    </div>;
}

function StoryMentions({ held }: { held?: SportsHeadlineMentions[string] }) {
    if (!held?.mentions.length) return null;
    return <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ge-sidebar-muted)]">
        <span>In Unified Memory:</span>
        {held.mentions.slice(0, 4).map(item => <button key={item.id} type="button" className="sports-headline-chip" onClick={() => openMemory(item.id, item.label)} aria-label={`Open ${item.label} in Unified Memory`}>{item.label}</button>)}
    </div>;
}

function StoryMeta({ story }: { story: HeadlineStory<SportsNewsItem> }) {
    const others = story.publishers.slice(1);
    return <div className="text-[11px] leading-snug text-[var(--ge-sidebar-muted)]">
        <div><span className="text-[var(--ge-sidebar-copy)]">{story.lead.source || 'Publisher'}</span>{ago(story.lead.publishedAt) && <span> · {ago(story.lead.publishedAt)}</span>}</div>
        {others.length > 0 && <div>Also reported by {others.join(', ')}</div>}
    </div>;
}

function Story({ story, lead, held, ...rest }: { story: HeadlineStory<SportsNewsItem>; lead?: boolean; held?: SportsHeadlineMentions[string] } & Pick<Props, 'teams' | 'matches' | 'onOpenArticle' | 'onOpenTeam' | 'onOpenMatch'>) {
    const item=story.lead;
    const [small,setSmall]=useState(false);
    const badge=small||Boolean(item.imageUrl&&(/\/teamlogos\/|\/fixture-logo\//i.test(item.imageUrl)||rest.teams.some(team=>team.logo===item.imageUrl)));
    return <article className={`sports-headline-story ${lead ? 'is-lead' : ''}`}>
        {item.imageUrl && <button type="button" tabIndex={-1} aria-hidden="true" className={'sports-headline-image'+(badge?' is-mark':'')} onClick={() => rest.onOpenArticle(item)}>
            <img src={item.imageUrl} alt="" loading="lazy" decoding="async" onLoad={event=>setSmall(event.currentTarget.naturalWidth<=220&&event.currentTarget.naturalHeight<=220)} onError={(event) => { (event.currentTarget.parentElement as HTMLElement).style.display = 'none'; }} />
        </button>}
        <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
            <StoryMeta story={story} />
            <button type="button" onClick={() => rest.onOpenArticle(item)} className={`sports-headline-title ${lead ? 'text-[19px]' : 'text-[14px]'}`}>{item.title}</button>
            {item.summary && <p className={`text-[12.5px] leading-relaxed text-[var(--ge-sidebar-copy)]`}>{item.summary}</p>}
            <div className="mt-auto flex flex-col gap-2 pt-1">
                <StoryTeams story={story} teams={rest.teams} matches={rest.matches} onOpenTeam={rest.onOpenTeam} onOpenMatch={rest.onOpenMatch} />
                <StoryMentions held={held} />
            </div>
        </div>
    </article>;
}

function Availability({ league, teams, onOpenTeam, onOpenAthlete }: Pick<Props, 'league' | 'teams' | 'onOpenTeam' | 'onOpenAthlete'>) {
    const visible=useSportsVisible();
    const scope=league.espn;
    const [owned,setOwned]=useState<{key:string;value:{injuries:SportsAvailabilityItem[];moves:SportsAvailabilityItem[];errors:string[]}}|null>(null);
    const state=owned?.key===scope?owned.value:null;
    const [error, setError] = useState('');
    useEffect(() => {
        if(!visible||league.id==='HOME')return;
        setError('');
        const controller = new AbortController();
        fetchSportsMoves(league, controller.signal).then(result => { if(!controller.signal.aborted)setOwned({key:scope,value:result}); })
            .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Injuries and roster moves did not load.'); });
        return () => controller.abort();
    }, [league.id,league.espn,visible]);
    if (league.id === 'HOME') return null;
    const teamOf = (item: SportsAvailabilityItem) => teams.find(team => team.id === item.teamId);
    const teamButton = (item: SportsAvailabilityItem) => {
        const team = teamOf(item);
        return team ? <button type="button" className="hover:text-[var(--ge-sidebar-text)]" onClick={() => onOpenTeam(team)}>{item.teamName}</button> : <span>{item.teamName}</span>;
    };
    const section = (title: string, items: SportsAvailabilityItem[] | undefined, row: (item: SportsAvailabilityItem) => React.ReactNode) => <section className="sports-headline-panel">
        <h3 className="text-[13px] font-semibold text-[var(--ge-sidebar-text)]">{title}</h3>
        {!state && !error && <p className="mt-2 text-[12px] text-[var(--ge-sidebar-muted)]">Loading…</p>}
        {error && <p className="mt-2 text-[12px] text-[var(--ge-sidebar-muted)]">{error}</p>}
        {state && !items?.length && <p className="mt-2 text-[12px] text-[var(--ge-sidebar-muted)]">{state.errors.find(text => text.includes(title === 'Injuries' ? 'injury' : 'roster')) || `The provider lists none for ${league.label}.`}</p>}
        {!!items?.length && <ul className="mt-2 divide-y divide-(--ge-hair)">{items.map(item => <li key={item.id} className="flex gap-2.5 py-2.5"><Logo src={item.teamLogo || teamOf(item)?.logo} name={item.teamName} size={18} /><div className="min-w-0 flex-1">{row(item)}</div></li>)}</ul>}
    </section>;
    return <>
        {section('Injuries', state?.injuries.slice(0, 8), item => <>
            <div className="flex flex-wrap items-baseline gap-x-2">
                {item.athleteId && item.athleteName
                    ? <button type="button" className="text-[12.5px] font-medium text-[var(--ge-sidebar-text)] hover:text-(--ge-accent)" onClick={() => onOpenAthlete({ id: item.athleteId!, name: item.athleteName!, position: item.position }, item.teamId ? { id: item.teamId, name: item.teamName } : null)}>{item.athleteName}</button>
                    : <span className="text-[12.5px] font-medium text-[var(--ge-sidebar-text)]">{item.athleteName || 'Player'}</span>}
                <span className="text-[11px] text-[var(--ge-sidebar-muted)]">{[item.position, item.status].filter(Boolean).join(' · ')}</span>
            </div>
            {!restatesStatus(item) && <p className="mt-0.5 text-[12px] leading-snug text-[var(--ge-sidebar-copy)]">{item.text}</p>}
            <div className="mt-0.5 text-[11px] text-[var(--ge-sidebar-muted)]">{teamButton(item)} · {ago(item.date)}</div>
        </>)}
        {section('Roster moves', state?.moves.slice(0, 6), item => <>
            <p className="text-[12px] leading-snug text-[var(--ge-sidebar-copy)]">{item.text}</p>
            <div className="mt-0.5 text-[11px] text-[var(--ge-sidebar-muted)]">{teamButton(item)} · {day(item.date)}</div>
        </>)}
    </>;
}

function Briefing({ league, stories, onOpenArticle }: { league: SportsLeagueRef; stories: HeadlineStory<SportsNewsItem>[]; onOpenArticle: Props['onOpenArticle'] }) {
    const [selection, setSelection] = useState<ResearchSelection | null>(null);
    const initial = useMemo(savedModel, []);
    const visible=useSportsVisible();
    const [ownedShown,setOwnedShown]=useState<{key:string;briefing:SportsBriefing;earlier:boolean}|null>(null);
    const [running, setRunning] = useState<{ started: number; controller: AbortController } | null>(null);
    const [elapsed, setElapsed] = useState(0);
    const [error, setError] = useState('');
    const headlines = useMemo(() => stories.slice(0, 16).map(story => ({ title: story.lead.title, summary: story.lead.summary || '', url: story.lead.url || '', source: story.lead.source || '', publishedAt: story.lead.publishedAt || '' })), [stories]);
    const leagueRef=useRef(league.espn);leagueRef.current=league.espn;
    const request = selection ? { model: selection.model, effort: selection.effort, headlines, previousObjectId: readLocal(SHOWN_KEY(league.id)) || undefined } : null;
    const requestKey=request?JSON.stringify([league.espn,request.model,request.effort,headlines.map(item=>[item.url,item.title,item.summary.slice(0,600),item.source,item.publishedAt]).sort()]):'';
    const latestKey=useRef(requestKey);latestKey.current=requestKey;
    const shown=ownedShown?.key===requestKey?ownedShown:null;
    const setShown=(value:{briefing:SportsBriefing;earlier:boolean}|null)=>setOwnedShown(value?{key:requestKey,...value}:null);

    const runningRef=useRef<AbortController|null>(null),lookupRef=useRef<AbortController|null>(null);
    useEffect(() => () => runningRef.current?.abort(), []);
    useEffect(()=>{runningRef.current?.abort();runningRef.current=null;lookupRef.current?.abort();setRunning(null);setError('');},[requestKey]);
    // What is already kept for this set and model, or the briefing shown before; never a model call.
    useEffect(() => {
        if(!visible||!request||!headlines.length||league.id==='HOME'||runningRef.current)return;
        const controller=new AbortController();lookupRef.current=controller;
        lookupSportsBriefing(league, request, controller.signal).then(found => {
            if(controller.signal.aborted||latestKey.current!==requestKey||runningRef.current)return;
            if (found.current) { setShown({ briefing: found.current, earlier: false }); writeLocal(SHOWN_KEY(league.id), found.current.objectId); }
            else setShown(found.previous ? { briefing: found.previous, earlier: true } : null);
        }).catch(() => { /* lookup is a convenience; Write still works */ });
        return () => controller.abort();
    }, [requestKey,visible]);
    const ownerWindow = useOwnerWindow();
    useEffect(() => {
        if (!running) return;
        const timer = startVisibilityOwnedInterval(() => setElapsed(Math.round((Date.now() - running.started) / 1000)), 1000, { ownerWindow });
        return () => timer.stop();
    }, [running, ownerWindow]);

    const write = async () => {
        if(!visible||!request||runningRef.current)return;
        lookupRef.current?.abort();const controller=new AbortController(),forLeague=league.espn,forKey=requestKey;
        runningRef.current = controller; setRunning({ started: Date.now(), controller }); setElapsed(0); setError('');
        try {
            const briefing = await writeSportsBriefing(league, request, controller.signal);
            if(controller.signal.aborted||runningRef.current!==controller||leagueRef.current!==forLeague||latestKey.current!==forKey)return;
            setShown({ briefing, earlier: false }); writeLocal(SHOWN_KEY(league.id), briefing.objectId);
        } catch (reason) {
            if(!controller.signal.aborted&&leagueRef.current===forLeague&&latestKey.current===forKey)setError(reason instanceof Error ? reason.message : 'The briefing could not be written.');
        } finally {
            if (runningRef.current === controller) { runningRef.current = null; setRunning(null); }
        }
    };
    const choose = (choice: ResearchSelection | null) => { setSelection(choice); if (choice) writeLocal(MODEL_KEY, JSON.stringify(choice)); };
    const briefing = shown?.briefing;
    const citeTitle = (cite: number) => briefing?.headlines[cite - 1];
    const openCite = (cite: number) => {
        const item = citeTitle(cite);
        if (!item) return;
        const match = stories.find(story => story.lead.url === item.url || story.lead.title === item.title)?.lead;
        onOpenArticle(match || { id: item.url, title: item.title, summary: '', url: item.url, source: item.source, publishedAt: item.publishedAt, category: 'sports' });
    };

    return <section className="sports-headline-panel" aria-label="Briefing">
        <div className="flex items-start justify-between gap-3">
            <div>
                <h3 className="text-[13px] font-semibold text-[var(--ge-sidebar-text)]">Briefing</h3>
                <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--ge-sidebar-muted)]">{league.id === 'HOME' ? 'Choose a league to write its briefing.' : `Up to three points from the ${headlines.length} stories shown, each citing its headlines. Model analysis, not reporting.`}</p>
            </div>
        </div>
        {league.id !== 'HOME' && <>
            <div className="mt-3 flex flex-wrap items-center gap-2">
                <ReaderResearchControl contextLabel="Briefing model" initialSelection={initial} onSelection={choose} disabled={Boolean(running)} />
                {running
                    ? <button type="button" className="ge-btn ge-btn-small" onClick={() => { running.controller.abort(); setRunning(null); }}>Cancel</button>
                    : <button type="button" className="ge-btn ge-btn-small" disabled={!request || !headlines.length || Boolean(shown && !shown.earlier)} onClick={() => void write()}>{shown && !shown.earlier ? 'Briefing is current' : 'Write briefing'}</button>}
            </div>
            {running && <p className="mt-3 text-[12px] text-[var(--ge-sidebar-muted)]" role="status">Writing with {modelName(request?.model || '')} · {elapsed} s</p>}
            {error && <p className="mt-3 text-[12px] text-[#e6b8b8]" role="alert">{error}</p>}
            {briefing && <div className="mt-3">
                {shown?.earlier && <p className="mb-2 text-[11.5px] text-[var(--ge-sidebar-muted)]">Written {ago(briefing.createdAt)} from an earlier set of headlines.</p>}
                <ol className="space-y-2.5">
                    {briefing.points.map((point, index) => <li key={index} className="flex gap-2.5 text-[12.5px] leading-relaxed text-[var(--ge-sidebar-copy)]">
                        <span className="mt-[1px] w-4 shrink-0 text-right text-[11px] text-[var(--ge-sidebar-muted)]">{index + 1}</span>
                        <span>{point.text}{' '}{point.cites.map(cite => <button key={cite} type="button" className="sports-headline-cite" title={citeTitle(cite)?.title} aria-label={`Open cited headline: ${citeTitle(cite)?.title || cite}`} onClick={() => openCite(cite)}>{citeTitle(cite)?.source || `Source ${cite}`}</button>)}</span>
                    </li>)}
                </ol>
                {briefing.changed && <p className="mt-3 border-t border-(--ge-hair) pt-2.5 text-[12px] leading-snug text-[var(--ge-sidebar-copy)]"><span className="text-[var(--ge-sidebar-muted)]">Since the last briefing: </span>{briefing.changed}</p>}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-(--ge-hair) pt-2.5 text-[11px] text-[var(--ge-sidebar-muted)]">
                    <span>{modelName(briefing.model)} · {briefing.effort} · {clock(briefing.createdAt)}{briefing.elapsedMs ? ` · ${Math.round(briefing.elapsedMs / 1000)} s` : ''}</span>
                    <button type="button" className="ge-btn ge-btn-small" onClick={() => openMemory(briefing.objectId, `${league.label} headline briefing`)}><Database className="h-3.5 w-3.5" /> Open in Unified Memory</button>
                </div>
            </div>}
        </>}
    </section>;
}

export default function SportsHeadlines(props: Props) {
    const { league, articles, loading } = props;
    const visible=useSportsVisible();
    const stories = useMemo(() => groupHeadlineStories(articles), [articles]);
    const [held, setHeld] = useState<SportsHeadlineMentions>({});
    const urls = useMemo(() => stories.slice(0, 24).map(story => story.lead.url).filter(Boolean), [stories]);
    useEffect(() => {
        setHeld({});
        if(!visible||!urls.length)return;
        const controller = new AbortController();
        fetchSportsHeadlineMentions(urls, controller.signal).then(result => { if (!controller.signal.aborted) setHeld(result); }).catch(() => { /* Memory mentions are optional */ });
        return () => controller.abort();
    }, [visible,league.espn,JSON.stringify(stories.slice(0,24).map(story=>[story.lead.url,story.lead.title,story.lead.summary,story.lead.observedAt]))]);

    // The side column scrolls on its own beside the stories (owner, 28 Nov 2026: the main view and the two side panels
    // scroll separately). Scrollbars stay hidden app-wide, so a soft fade shows when more of the column is below.
    const sideRef = useRef<HTMLElement>(null);
    const [sideMore, setSideMore] = useState(false);
    useEffect(() => {
        const side = sideRef.current;
        if (!side) return;
        const check = () => setSideMore(side.scrollHeight - side.scrollTop - side.clientHeight > 4);
        check();
        side.addEventListener('scroll', check, { passive: true });
        const observer = new ResizeObserver(check);
        observer.observe(side);
        Array.from(side.children).forEach(child => observer.observe(child));
        return () => { side.removeEventListener('scroll', check); observer.disconnect(); };
    }, [league.id]);

    const [lead, ...rest] = stories;
    // All leagues together have no briefing or availability list of their own: the stories take the width.
    const home = league.id === 'HOME';
    return <div className={`sports-headlines grid grid-cols-1 gap-5 ${home ? '' : 'xl:grid-cols-[minmax(0,1fr)_340px]'}`}>
        <div className="flex min-w-0 flex-col gap-4">
            {loading && !lead && <div className="sports-headline-panel text-[12px] text-[var(--ge-sidebar-muted)]">Loading headlines…</div>}
            {!loading&&!lead&&<div className="sports-headline-panel text-[12px] text-[var(--ge-sidebar-muted)]">{props.unavailable?'Headlines unavailable.':`No headlines listed for ${league.label} right now.`}</div>}
            {lead && <Story story={lead} lead held={held[lead.lead.url]} {...props} />}
            {rest.length > 0 && <div className={`grid grid-cols-1 gap-4 ${rest.length > 1 ? home ? 'lg:grid-cols-2 2xl:grid-cols-3' : 'lg:grid-cols-2' : ''}`}>{rest.map(story => <Story key={story.lead.id || story.lead.url || story.lead.title} story={story} held={held[story.lead.url]} {...props} />)}</div>}
            {props.after}
        </div>
        {!home && <aside ref={sideRef} className="sports-headlines-side flex min-w-0 flex-col gap-4" data-more={sideMore ? 'true' : undefined}>
            <Briefing league={league} stories={stories} onOpenArticle={props.onOpenArticle} />
            <Availability league={league} teams={props.teams} onOpenTeam={props.onOpenTeam} onOpenAthlete={props.onOpenAthlete} />
        </aside>}
    </div>;
}
