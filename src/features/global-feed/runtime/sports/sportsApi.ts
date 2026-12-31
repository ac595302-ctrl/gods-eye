import type { SportsCheck, SportsStat } from '../../contracts/sportsObservations';
import { noJson } from '../../../../shared/noJson';
export interface SportsLeagueRef {
    id: string;
    label: string;
    espn: string;
}

export interface SportsNewsItem {
    id: string;
    title: string;
    summary: string;
    url: string;
    apiUrl?: string;
    imageUrl?: string;
    source: string;
    publishedAt: string;
    observedAt?:string;
    category: string;
    tacticalContext?: string;
    leagueId?: string;
}

export type SportsMemoryStatus = {
  state:'saved'; objectId:string; revision:number; sections:Array<{
    sourceId:string; generation:number; contentRevision:string; policyRevision:string;
    checkedAt:string; slot:string; objectId:string; revision:number; hash:string;
  }>;
} | {state:'unavailable'};
export interface Match {
    observation?: SportsCheck;
    id: string;
    name: string;
    status: string;
    statusDetail: string;
    venue: string;
    startTime?: string;
    clock?: string;
    period?: number;
    phase?: string;
    timeSet?: boolean;
    race?: { name: string; circuit: string; place: string; session: string; sessions: Array<{ name: string; time: string; status: string }>; order: Array<{ position: number; name: string; team?: string }> };
    home: { id: string; name: string; score: string; badge?: string; record?: string; memoryObjectId?: string };
    away: { id: string; name: string; score: string; badge?: string; record?: string; memoryObjectId?: string };
    league?: string;
    /** Returned only after the selected event and its listing are committed. */
    memory?:SportsMemoryStatus;
    memoryObjectId?: string;
}

export interface SportsScoringEvent {
    id: string;
    sport: string;
    type: string;
    label: string;
    teamId?: string;
    teamName?: string;
    teamLogo?: string;
    period?: string;
    clock?: string;
    score?: string;
    scoreValue?: number;
    text: string;
    primary?: { id?: string; name: string; role?: string; headshot?: string; stat?: string };
    secondary?: Array<{ id?: string; name: string; role?: string; headshot?: string; stat?: string }>;
    metadata?: Array<{ label: string; value: string }>;
}

export interface Standing {
    id: string;
    rank: number;
    team: { name: string; abbreviation: string; logo: string };
    record: string;
    points?: string;
    group?: string;
    pct?: number;
    clinch?: string;
    columns?: Array<{ key: string; label: string; title: string; value: string }>;
}

export interface SportsTeamProfile {
    id: string;
    name: string;
    shortName: string;
    abbreviation: string;
    logo: string;
    color?: string;
    alternateColor?: string;
    recordSummary?: string;
    standingSummary?: string;
    venue?: string;
    leagueId?: string;
}

export interface SportsAthleteProfile {
    /** Its Unified Memory record (sportsMemory.ts). */
    memory?:SportsMemoryStatus;
    memoryObjectId?: string;
    id: string;
    name: string;
    shortName?: string;
    jersey?: string;
    position?: string;
    headshot?: string;
    age?: number;
    height?: string;
    weight?: string;
    experience?: string;
    college?: string;
    birthPlace?: string;
    status?: string;
    salary?: string;
    statsScope?: string;
    availability?: { profile: boolean; statistics: boolean };
    checkedAt?: Partial<Record<'profile' | 'statistics', string>>;
    listedTeam?: { id: string; name: string };
    quickStats?: Array<{ label: string; value: string; rank?: string }>;
    stats?: SportsStat[];
}

export interface SportsTeamDetail {
    /** Its Unified Memory record (sportsMemory.ts). */
    memory?:SportsMemoryStatus;
    memoryObjectId?: string;
    team: SportsTeamProfile;
    stats: SportsStat[];
    roster: Array<{ group: string; athletes: SportsAthleteProfile[] }>;
    schedule: Array<{
        id: string;
        date: string;
        name: string;
        status: string;
        statusDetail?: string;
        opponent: string;
        opponentId?: string;
        opponentLogo?: string;
        homeAway?: string;
        score?: string;
        teamScore?: string;
        opponentScore?: string;
        result?: string;
        venue?: string;
        seasonYear?: number;
    }>;
    seasonYear?: number;
    requestedSeason?: number;
    scheduleOmitted?: number;
    checkedAt?: Partial<Record<'profile' | 'roster' | 'statistics' | 'schedule', string>>;
    leaders: Array<{ label: string; value: string; athlete?: string; headshot?: string }>;
    diagnostics: { generatedAt: string; errors: string[] };
}

export interface SportsFeedBundle {
    news: SportsNewsItem[];
    videos: SportsNewsItem[];
    headlines: SportsNewsItem[];
    checks?:SportsCheck[];
}

export interface SportsLeagueBundle {
    league: { id: string; label: string; endpoint: string };
    feed: SportsFeedBundle;
    matches: Match[];
    standings: Standing[];
    diagnostics: {
        checks?: SportsCheck[];
        generatedAt: string;
        source: string;
        newsCount: number;
        matchCount: number;
        standingCount: number;
        errors: string[];
    };
}

const BUILT_IN_LEAGUE_IDS = new Set(['HOME', 'NFL', 'NBA', 'MLB', 'NHL', 'PL', 'LL', 'UCL', 'F1', 'MLS', 'WNBA', 'CFB']);
const ENDPOINT_PATTERN = /^[a-z0-9.-]+\/[a-z0-9.-]+$/i;

const fetchJson = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
    const response = await fetch(url, {
        signal,
        headers: { Accept: 'application/json' }
    });
    if (!response.ok) {
        const payload = await response.json().catch(noJson);
        throw Object.assign(new Error(payload?.error || `Sports API returned ${response.status}`),{status:response.status,retryAt:typeof payload?.retryAt==='number'?payload.retryAt:undefined});
    }
    return response.json() as Promise<T>;
};

const routeForLeague = (league: SportsLeagueRef | string) => {
    if (typeof league === 'string') {
        const token = league.trim();
        if (BUILT_IN_LEAGUE_IDS.has(token.toUpperCase())) return `/api/sports/league/${encodeURIComponent(token.toUpperCase())}`;
        if (ENDPOINT_PATTERN.test(token)) return `/api/sports/league/CUSTOM?endpoint=${encodeURIComponent(token.toLowerCase())}`;
        return `/api/sports/league/${encodeURIComponent(token)}`;
    }

    const id = league.id.trim().toUpperCase();
    if (BUILT_IN_LEAGUE_IDS.has(id)) return `/api/sports/league/${encodeURIComponent(id)}`;
    return `/api/sports/league/CUSTOM?endpoint=${encodeURIComponent(league.espn)}`;
};

const summaryRoute = (leagueId: string, matchId: string) => {
    const token = leagueId.trim();
    if (BUILT_IN_LEAGUE_IDS.has(token.toUpperCase())) {
        return `/api/sports/summary/${encodeURIComponent(token.toUpperCase())}/${encodeURIComponent(matchId)}`;
    }
    if (ENDPOINT_PATTERN.test(token)) {
        return `/api/sports/summary/CUSTOM/${encodeURIComponent(matchId)}?endpoint=${encodeURIComponent(token.toLowerCase())}`;
    }
    return `/api/sports/summary/${encodeURIComponent(token)}/${encodeURIComponent(matchId)}`;
};

const resourceRoute = (resource: 'scoreboard' | 'news' | 'standings' | 'teams' | 'team' | 'athlete' | 'moves' | 'briefing', league: SportsLeagueRef | string, id?: string) => {
    const leagueRef = typeof league === 'string' ? { id: league, espn: league, label: league } : league;
    const token = leagueRef.id.trim();
    const builtIn = BUILT_IN_LEAGUE_IDS.has(token.toUpperCase());
    const leaguePath = builtIn ? encodeURIComponent(token.toUpperCase()) : 'CUSTOM';
    const endpoint = builtIn ? '' : `?endpoint=${encodeURIComponent((leagueRef.espn || token).toLowerCase())}`;
    const idPath = id ? `/${encodeURIComponent(id)}` : '';
    return `/api/sports/${resource}/${leaguePath}${idPath}${endpoint}`;
};

const ENDPOINTS:Record<string,string>={HOME:'all',NFL:'football/nfl',NBA:'basketball/nba',MLB:'baseball/mlb',NHL:'hockey/nhl',PL:'soccer/eng.1',LL:'soccer/esp.1',UCL:'soccer/uefa.champions',F1:'racing/f1',MLS:'soccer/usa.1',WNBA:'basketball/wnba',CFB:'football/college-football'};
const HOME_ENDPOINTS=new Set(['NFL','NBA','MLB','NHL','PL','F1'].map(id=>ENDPOINTS[id]));
export function sportsLeagueEndpoint(league:SportsLeagueRef|string){
    const id=typeof league==='string'?league:league.id;
    return ENDPOINTS[id.toUpperCase()]||(typeof league==='string'?league:league.espn).trim().toLowerCase();
}
export function sportsLeagueToken(league:SportsLeagueRef|string){
    const id=typeof league==='string'?league:league.id;
    const endpoint=sportsLeagueEndpoint(league);
    return Object.keys(ENDPOINTS).find(key=>ENDPOINTS[key]===endpoint)||endpoint;
}
export type SportsRead<T>={data:T;checks:SportsCheck[]};
type ResourcePayload={league?:{id?:string;endpoint?:string};checks?:SportsCheck[]};
/** A transport answer belongs to its exact endpoint and requested provider
 * date. Compatibility responses may omit checks, but receive no freshness
 * claim. Actual checked responses cannot name another selection. */
export function checkedSportsResource<T>(league:SportsLeagueRef|string,resource:SportsCheck['resource'],scope:string,value:ResourcePayload,data:T):SportsRead<T>{
    const endpoint=sportsLeagueEndpoint(league),token=sportsLeagueToken(league);
    if(value.league?.endpoint&&value.league.endpoint!==endpoint||value.league?.id&&value.league.id!=='CUSTOM'&&value.league.id!==token)
      throw Error('The response belongs to a different league.');
    const checks=value.checks??[];
    if(!Array.isArray(checks)||checks.some(check=>!check||check.resource!==resource||check.scope!==scope||
      (token==='HOME'?!HOME_ENDPOINTS.has(check.endpoint)||ENDPOINTS[check.league]!==check.endpoint:check.endpoint!==endpoint||check.league!==token)))throw Error('The response belongs to a different resource or period.');
    return {data,checks};
}
export async function fetchSportsScores(league:SportsLeagueRef|string,day:string|null,signal?:AbortSignal):Promise<SportsRead<Match[]>>{
    const route=resourceRoute('scoreboard',league),path=day?`${route}${route.includes('?')?'&':'?'}date=${encodeURIComponent(day)}`:route;
    const value=await fetchJson<ResourcePayload&{matches:Match[]}>(path,signal);
    if(!Array.isArray(value.matches))throw Error('The provider did not supply scores.');
    const endpoint=sportsLeagueEndpoint(league),token=sportsLeagueToken(league);
    if(value.matches.some(match=>!match?.id||match.league&&(token==='HOME'?!HOME_ENDPOINTS.has(sportsLeagueEndpoint(match.league)):match.league!==token)||
      match.observation&&(match.observation.resource!=='scoreboard'||match.observation.scope!==(day||'current')||
        (token==='HOME'?!HOME_ENDPOINTS.has(match.observation.endpoint)||ENDPOINTS[match.observation.league]!==match.observation.endpoint||
         !!match.league&&sportsLeagueEndpoint(match.league)!==match.observation.endpoint:match.observation.endpoint!==endpoint||match.observation.league!==token))))throw Error('A game belongs to a different league or scoreboard date.');
    return checkedSportsResource(league,'scoreboard',day||'current',value,value.matches);
}
export async function fetchSportsNewsResource(league:SportsLeagueRef|string,signal?:AbortSignal):Promise<SportsRead<SportsFeedBundle>>{
    const value=await fetchJson<ResourcePayload&{feed:SportsFeedBundle}>(resourceRoute('news',league),signal);
    if(!value.feed||!Array.isArray(value.feed.news)||!Array.isArray(value.feed.headlines)||!Array.isArray(value.feed.videos))throw Error('The provider did not supply headlines.');
    return checkedSportsResource(league,'headlines','current',{...value,checks:value.checks??value.feed.checks},value.feed);
}
export async function fetchSportsDirectory(league:SportsLeagueRef|string,signal?:AbortSignal):Promise<SportsRead<SportsTeamProfile[]>>{
    const value=await fetchJson<ResourcePayload&{teams:SportsTeamProfile[]}>(resourceRoute('teams',league),signal);
    if(!Array.isArray(value.teams))throw Error('The provider did not supply a team directory.');
    return checkedSportsResource(league,'teams','current',value,value.teams);
}
export async function fetchSportsTable(league:SportsLeagueRef|string,signal?:AbortSignal):Promise<SportsRead<Standing[]>>{
    const value=await fetchJson<ResourcePayload&{standings:Standing[]}>(resourceRoute('standings',league),signal);
    if(!Array.isArray(value.standings))throw Error('The provider did not supply standings.');
    return checkedSportsResource(league,'standings','current',value,value.standings);
}

export const fetchSportsBundle = (league: SportsLeagueRef | string, signal?: AbortSignal) =>
    fetchJson<SportsLeagueBundle>(routeForLeague(league), signal);

/** One day's games for a league. */
export const fetchSportsDay = (league: SportsLeagueRef | string, day: string, signal?: AbortSignal) => {
    const route = resourceRoute('scoreboard', league);
    return fetchJson<{ matches: Match[]; checks?:SportsCheck[] }>(`${route}${route.includes('?') ? '&' : '?'}date=${encodeURIComponent(day)}`, signal);
};

export const fetchSportsMatchDetails = (matchId: string, leagueId: string, signal?: AbortSignal, day?:string) => {
    const path=summaryRoute(leagueId,matchId);
    return fetchJson<any>(day ? path+(path.includes('?')?'&':'?')+'date='+encodeURIComponent(day):path,signal);
};

export const fetchSportsTeams = (league: SportsLeagueRef | string, signal?: AbortSignal) =>
    fetchJson<{ teams: SportsTeamProfile[] }>(resourceRoute('teams', league), signal);

export const fetchSportsTeamDetails = (league: SportsLeagueRef | string, teamId: string, signal?: AbortSignal, season?: number,scheduleOnly=false) => {
    const route = resourceRoute('team', league, teamId);
    const separator = route.includes('?') ? '&' : '?';
    return fetchJson<SportsTeamDetail>(season ? `${route}${separator}season=${encodeURIComponent(String(season))}${scheduleOnly?'&section=schedule':''}` : route, signal);
};

/** `team`: the team the profile was opened from, so Unified Memory can record the roster link. */
export const fetchSportsAthleteDetails = (league: SportsLeagueRef | string, athleteId: string, signal?: AbortSignal, team?: { id: string; name: string } | null) => {
    const route = resourceRoute('athlete', league, athleteId), separator = route.includes('?') ? '&' : '?';
    return fetchJson<SportsAthleteProfile>(team?.id ? `${route}${separator}teamId=${encodeURIComponent(team.id)}&teamName=${encodeURIComponent(team.name)}` : route, signal);
};

/** The league's newest injury updates and roster moves, as the provider lists them (Headlines). */
export interface SportsAvailabilityItem { kind: 'injury' | 'move'; id: string; date: string; teamId?: string; teamName: string; teamLogo?: string; athleteId?: string; athleteName?: string; position?: string; status?: string; text: string }
export const fetchSportsMoves = (league: SportsLeagueRef | string, signal?: AbortSignal) =>
    fetchJson<{ injuries: SportsAvailabilityItem[]; moves: SportsAvailabilityItem[]; generatedAt: string; errors: string[] }>(resourceRoute('moves', league), signal);

const postJson = async <T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> => {
    const response = await fetch(url, { method: 'POST', signal, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) {
        const payload = await response.json().catch(noJson);
        throw new Error(payload?.error || `Sports API returned ${response.status}`);
    }
    return response.json() as Promise<T>;
};

/** People and organisations Unified Memory already holds for each headline's article (no model call). */
export type SportsHeadlineMentions = Record<string, { articleObjectId: string; mentions: Array<{ id: string; label: string; subtype: string }> }>;
export const fetchSportsHeadlineMentions = (urls: string[], signal?: AbortSignal) =>
    postJson<{ byUrl: SportsHeadlineMentions }>('/api/sports/headlines/mentions', { urls }, signal).then(result => result.byUrl);

/** A model briefing of the league's headlines, kept in Unified Memory (server: sports/sportsBriefing.ts). */
export interface SportsBriefing {
    objectId: string; league: string; leagueLabel: string; headlineHash: string;
    headlines: Array<{ title: string; url: string; source: string; publishedAt: string }>;
    points: Array<{ text: string; cites: number[] }>; changed: string | null; model: string; effort: string; createdAt: string; elapsedMs?: number; reused: boolean;
}
export type SportsBriefingRequest = { model: string; effort: string; headlines: Array<{ title: string; summary?: string; url?: string; source?: string; publishedAt?: string }>; previousObjectId?: string };
const briefingRoute = (league: SportsLeagueRef, suffix = '') => {
    const route = resourceRoute('briefing', league), [path, query] = route.split('?');
    return `${path}${suffix}${query ? '?' + query : ''}`;
};
/** The briefing already written for this set and model, and the one shown before; never runs a model. */
export const lookupSportsBriefing = (league: SportsLeagueRef, request: SportsBriefingRequest, signal?: AbortSignal) =>
    postJson<{ current: SportsBriefing | null; previous: SportsBriefing | null }>(briefingRoute(league, '/lookup'), request, signal);
/** Writes one (a model call through the signed-in Codex catalog), or returns the one already kept for this set. */
export const writeSportsBriefing = (league: SportsLeagueRef, request: SportsBriefingRequest, signal?: AbortSignal) =>
    postJson<SportsBriefing>(briefingRoute(league), request, signal);
