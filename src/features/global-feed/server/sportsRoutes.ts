import {inspectSportsCitation} from '../../../platform/memory/server/sources/sportsCitation';
import {inspectSportsReceipt} from './sports/sportsReceipt';
import { sportsRetention } from './sports/sportsRetention';
import {withSportsRead,sportsReadAborted,checkSportsRead} from './sports/resources';
import { calendarDay, sportsYear } from '../contracts/sportsObservations';
import type express from 'express';
import type { RequestHandler } from 'express';
type SportsServices = Pick<typeof import('./sports/service'),
  'getSportsHealthReport' | 'getSportsLeagueBundle' | 'getSportsMatchDetails' | 'getSportsNews' | 'getSportsRssFeed' | 'searchSportsNews' | 'getSportsScoreboard' | 'getSportsStandings' | 'getSportsTeams' | 'getSportsTeamDetails' | 'getSportsAthleteDetails' | 'getSportsLeagueMoves' | 'resolveSportsLeague' | 'SPORTS_LEAGUES'>;
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { retainSportsAthlete, retainSportsTeam } from './sports/sportsMemory';
import {retainSportsMatchSummary} from './sports/sportsSummaryMemory';
import type { SportsLeagueConfig, SportsMatch } from './sports/service';
import { lookupSportsBriefing, sportsHeadlineMentions, writeSportsBriefing } from './sports/sportsBriefing';
import type { ResearchEngine, ResearchEngineStatus } from '../../../shared/externalResearch';
/** `memory`: Unified Memory for the desk's reads (sports/sportsMemory.ts); without it the desk only reads. */
/** `research` and the guards: the headline briefing (sports/sportsBriefing.ts), a model call the operator asks for and
 * a Memory write, so it needs the local-mutation guard; Memory reads need the sensitive-read guard. */
export type SportsRouteDependencies = SportsServices & Partial<Pick<typeof import("./sports/service"), "readSportsScoreboard"|"readSportsTeams"|"readSportsStandings">> & { expensiveApiLimiter: RequestHandler; memory?: () => IntelRuntimeStore;
  research?: { status(signal?: AbortSignal, engineId?: string): Promise<{ engines: ResearchEngineStatus[] }>; engine(id: string): ResearchEngine;reserveSlot?():null|(()=>void) };
  requireSensitiveRead?: RequestHandler; requireLocalMutation?: RequestHandler };
/** Register at the original middleware position; services remain single-owner. */
export function registerSportsRoutes(app: express.Express, deps: SportsRouteDependencies) {
  const { expensiveApiLimiter, getSportsHealthReport, getSportsLeagueBundle, getSportsMatchDetails, getSportsNews, getSportsRssFeed, searchSportsNews, getSportsScoreboard, getSportsStandings, getSportsTeams, getSportsTeamDetails, getSportsAthleteDetails, resolveSportsLeague, SPORTS_LEAGUES } = deps;
  // BEGIN PRESERVED SPORTS
  const resolveSportsRequestLeague = (leagueId: string, endpoint?: string) => {
    const league = resolveSportsLeague(leagueId, endpoint);
    if (!league) {
      const error = new Error("Unsupported sports league or ESPN endpoint");
      (error as any).status = 400;
      throw error;
    }
    return league;
  };

  const sendSportsError = (res: express.Response, error: any) => {
    if (res.destroyed || res.writableEnded || sportsReadAborted()) return;
    if (Number.isSafeInteger(error?.retryAt)) res.set('Retry-After', String(Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000))));
    const status = error?.status || (error?.name === "AbortError" ? 504 : 500);
    if (status >= 500) console.error("Sports API error:", error);
    res.status(status).json({ error: error?.message || "Sports API request failed", retryAt: error?.retryAt });
  };

  const retention=sportsRetention(deps.memory);
  const leagueOfMatch=(fallback:SportsLeagueConfig)=>(match:SportsMatch)=>{
    const own=match.league?resolveSportsLeague(match.league):null;
    if(fallback.id==='HOME') return own;
    return match.league && own?.endpoint!==fallback.endpoint ? null : fallback;
  };
  function deliver<T extends {objectId:string}>(work:(store:IntelRuntimeStore)=>T) {
    if(deps.memory) try {
      const receipt=work(deps.memory());
      return { memoryObjectId:receipt.objectId, memory:{state:'saved' as const,...receipt} };
    } catch { /* Serving the provider read is independent of an authorized save. */ }
    return {memoryObjectId:undefined,memory:{state:'unavailable' as const}};
  }

  app.use("/api/sports", expensiveApiLimiter, (req, res, next) => {
    if (req.method !== 'GET') return next();
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    withSportsRead(controller.signal, next);
  });

  // A sports receipt reveals retained data and is never a public GET.
  if(deps.memory&&deps.requireSensitiveRead)app.post('/api/sports/receipt',deps.requireSensitiveRead,(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(/^Bearer\s+gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).end();
    try{
      const store=deps.memory!();
      if(typeof req.body?.sportsCitation==='string'&&Object.keys(req.body).length===1&&req.body.sportsCitation.length<=200)
        return void res.json(inspectSportsCitation(store,req.body.sportsCitation));
      res.json(inspectSportsReceipt(store,req.body));
    }catch{return void res.status(409).json({error:'The sports evidence is unavailable.'});}
  });

  app.get("/api/sports/leagues", (_req, res) => {
    res.json({
      leagues: Object.values(SPORTS_LEAGUES).map(({ id, label, endpoint }) => ({ id, label, endpoint })),
    });
  });

  app.get("/api/sports/health", async (_req, res) => {
    try {
      res.json(await getSportsHealthReport());
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/league/:leagueId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const bundle = await getSportsLeagueBundle(league);
      const matches = Array.isArray(bundle.matches) ? bundle.matches : [];
      checkSportsRead();
      res.json({ ...bundle, matches, retention:retention.board(matches,leagueOfMatch(league)) });
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/scoreboard/:leagueId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const day = typeof req.query.date === 'string' && calendarDay(req.query.date) ? req.query.date : undefined;
      if (req.query.date !== undefined && !day) return res.status(400).json({ error: 'Choose one valid calendar day.' });
      const { matches, checks } = deps.readSportsScoreboard
        ? await deps.readSportsScoreboard(league, day)
        : { matches: await getSportsScoreboard(league, day), checks: [] };
      const board=Array.isArray(matches)?matches:[];
      checkSportsRead();
      res.json({ league, matches:board, checks, servedAt:new Date().toISOString(), retention:retention.board(board,leagueOfMatch(league)) });
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/standings/:leagueId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const result=deps.readSportsStandings?await deps.readSportsStandings(league):{standings:await getSportsStandings(league),checks:[]};
      checkSportsRead();res.json({league,...result});
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/teams/:leagueId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const result=deps.readSportsTeams?await deps.readSportsTeams(league):{teams:await getSportsTeams(league),checks:[]};
      checkSportsRead();res.json({league,...result});
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/team/:leagueId/:teamId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const season = typeof req.query.season === 'string' ? sportsYear(req.query.season) : undefined;
      if (req.query.season !== undefined && season === undefined) return res.status(400).json({ error: 'Invalid season.' });
      const scheduleOnly=req.query.section==='schedule';
      if(req.query.section!==undefined&&(!scheduleOnly||season===undefined))return res.status(400).json({error:'Choose an exact season schedule.'});
      const details = await getSportsTeamDetails(league, req.params.teamId, season,scheduleOnly);
      if (!details) return res.status(404).json({ error: "Team details unavailable" });
      if (details.team.id!==req.params.teamId) return res.status(409).json({error:'This is a different team.'});
      checkSportsRead();
      const saved=scheduleOnly&&(!details.checkedAt?.schedule||details.seasonYear!==season)?{memory:{state:'unavailable' as const}}:deliver(memory=>retainSportsTeam(memory,league,details));
      res.json({...details,...saved});
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/athlete/:leagueId/:athleteId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const details = await getSportsAthleteDetails(league, req.params.athleteId);
      if (!details) return res.status(404).json({ error: "Athlete details unavailable" });
      // A navigation hint is not evidence of team membership or even a named person.
      if (details.id!==req.params.athleteId) return res.status(409).json({error:'This is a different athlete.'});
      checkSportsRead();res.json({ ...details, ...deliver(memory=>retainSportsAthlete(memory,league,details)) });
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  // The league's latest injury updates and roster moves (Headlines).
  app.get("/api/sports/moves/:leagueId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      res.json(await deps.getSportsLeagueMoves(league));
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  // Headlines: people and organisations Memory already holds for each article; the briefing already written for this
  // set (no model call); and writing one, which the operator asks for.
  const refuse = (res: express.Response, why: string) => res.status(503).json({ error: why });
  const allow: RequestHandler = (_req, _res, next) => next();
  app.post("/api/sports/headlines/mentions", deps.requireSensitiveRead || allow, (req, res) => {
    if (!deps.memory) return refuse(res, "Unified Memory is unavailable.");
    try {
      const urls = Array.isArray(req.body?.urls) ? req.body.urls.filter((url: unknown) => typeof url === "string" && url.length <= 4000).slice(0, 24) : [];
      res.json({ byUrl: sportsHeadlineMentions(deps.memory(), urls) });
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });
  app.post("/api/sports/briefing/:leagueId/lookup", deps.requireSensitiveRead || allow, (req, res) => {
    if (!deps.memory) return refuse(res, "Unified Memory is unavailable.");
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      res.json(lookupSportsBriefing(deps.memory(), league, req.body));
    } catch (error: any) {
      sendSportsError(res, error?.name === "ZodError" ? Object.assign(Error("The briefing request is not valid."), { status: 400 }) : error);
    }
  });
  app.post("/api/sports/briefing/:leagueId", deps.requireLocalMutation || allow, async (req, res) => {
    if (!deps.memory || !deps.research) return refuse(res, "The briefing needs Unified Memory and the signed-in Codex catalog.");
    const controller = new AbortController();
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const status = (await deps.research.status(controller.signal, "codex")).engines.find((engine) => engine.id === "codex");
      if (!status) return res.status(409).json({ error: "Connect Codex to write a briefing." });
      const prior=lookupSportsBriefing(deps.memory(),league,req.body);if(prior.current)return void res.json(prior.current);
      const teams=await withSportsRead(controller.signal,()=>getSportsTeams(league)).catch(()=>[]);controller.signal.throwIfAborted();
      res.json(await writeSportsBriefing({store:deps.memory(),engine:deps.research.engine("codex"),status,teams,reserveSlot:deps.research.reserveSlot?()=>deps.research!.reserveSlot!():undefined},league,req.body,controller.signal));
    } catch (error: any) {
      if (controller.signal.aborted) return;
      sendSportsError(res, error?.name === "ZodError" ? Object.assign(Error("The model answer or the request did not have the expected form, so nothing was kept."), { status: 502 }) : error);
    }
  });

  app.get("/api/sports/news/:leagueId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const feed=await getSportsNews(league);checkSportsRead();
      res.json({league,feed,checks:feed.checks||[]});
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/search", async (req, res) => {
    try {
      const query = String(req.query.q || req.query.query || "").trim();
      if (!query) return res.status(400).json({ error: "Search query is required" });
      const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
      const league = req.query.leagueId
        ? resolveSportsRequestLeague(String(req.query.leagueId), String(req.query.endpoint || ""))
        : null;
      res.json(await searchSportsNews(query, limit, league));
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/summary/:leagueId/:eventId", async (req, res) => {
    try {
      const league = resolveSportsRequestLeague(req.params.leagueId, String(req.query.endpoint || ""));
      const day=typeof req.query.date==='string' && calendarDay(req.query.date)?req.query.date:undefined;
      if (req.query.date!==undefined && !day) return res.status(400).json({error:'Choose one valid calendar day.'});
      const details = await getSportsMatchDetails(league, req.params.eventId, day);
      if (!details) return res.status(404).json({ error: "Match details unavailable" });
      const found = "match" in details && details.match ? details.match as SportsMatch : null;
      if (!found || found.id!==req.params.eventId || !leagueOfMatch(league)(found))
        return res.status(409).json({error:'This summary does not identify the selected game.'});
      if(res.destroyed||res.writableEnded)return; const saved=deliver(memory=>retainSportsMatchSummary(memory,league,found,details));
      res.json({...details,match:{...found,...saved}});
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  app.get("/api/sports/rss", async (req, res) => {
    try {
      const feedUrl = String(req.query.url || "");
      res.json(await getSportsRssFeed(feedUrl));
    } catch (error: any) {
      sendSportsError(res, error);
    }
  });

  // END PRESERVED SPORTS
}
