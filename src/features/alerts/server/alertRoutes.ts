import type { Express, RequestHandler, Response } from 'express';
import express from 'express';
import { z } from 'zod';
import type { Alert } from '../shared/alertTypes';
import { localAlertRefusal } from '../shared/alertTypes';
import type { AlertEngine, AlertEvent } from './alertEngine';
import { alertRuleInputSchema, alertSituationSchema, type AlertArticle } from './alertRules';
import { checkedAlertArticles, type AlertSourceRead } from './alertPlaces';
import type { ArticlePlaceService } from '../../world-map/server/articlePlaceRoutes';
import { onHubEvent, sharedHub } from '../../external-apps/server/hub/sharedHub';
import { onFlowSignals } from '../../automation/server/sharedFlows';
import type { createAlertDelivery } from './alertDelivery';
import type { createAlertMemory } from './alertMemory';
import type { DatasetAlertWatcher } from './datasetAlertWatcher';
import { datasetChannelRefusal } from '../shared/datasetAlertText';
import type { StoryTimelines } from '../shared/developingPreview';
import type { OneAnswerService } from '../../ask-ai/server/research/oneAnswer';
import { writeAlertRule } from './alertWriter';
import type { FirstReportWatcher } from './firstReportWatcher';
import type { AlertJudge } from './alertJudge';
import type { AlertPersonalRanker } from './alertPersonal';
import { alertStoryLinks, type createAlertCoverage } from './alertCoverage';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';

/** Alert routes (7 Dec 2026). Operator only: an agent key reads alerts through the God's Eye connector and can only
 * propose a rule. Reading the list reads a small file in memory; nothing here runs a model. New News revisions are
 * queued during admission and checked after it, in slices of 40 so a large feed refresh never holds the server. */
const RECENT_LIMIT = 300, SLICE = 40, QUEUE_MAX = 4000;
const seenSchema = z.union([z.object({ all: z.literal(true) }).strict(), z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).strict()]);
const actionSchema = z.object({ action: z.enum(['seen', 'handled', 'dismissed', 'snoozed', 'reopened', 'important', 'not-important']), until: z.string().max(40).optional(), note: z.string().max(300).optional() }).strict();
const deliverSchema = z.object({ channelId: z.string().min(1).max(60) }).strict();
const doneSchema = z.object({ channelId: z.string().min(1).max(60), outcome: z.enum(['done', 'failed']), detail: z.string().max(200).optional() }).strict();

export function registerAlertRoutes(app: Express, deps: {
  read: RequestHandler; mutate: RequestHandler; engine: AlertEngine;
  delivery: ReturnType<typeof createAlertDelivery>; memory: ReturnType<typeof createAlertMemory>;
  /** Data rules on live datasets (F-407 A4). */
  datasets?: DatasetAlertWatcher;
  /** The stories of the last week, for the developing-story rule's check. */
  timelines?: () => Promise<StoryTimelines>;
  /** What each alert has to do with this person, and the optional judge (F-401 C and D). */
  sports?: {tick(): Promise<void>};
  personal?: AlertPersonalRanker; judge?: AlertJudge;
  /** The reports of an alert's story, as the Feed's articles, for Coverage Lens. */
  coverage?: ReturnType<typeof createAlertCoverage>;
  /** The reader of quick accounts on X (first reports). */
  firstReports?: FirstReportWatcher;
  /** The operator's own models: one press of "Write the rule" is one call. */
  models?: OneAnswerService;
  /** Subscribes to newly retained revisions; the listener must only queue. */
  subscribe(listener: (article: AlertArticle) => void): () => void;
  places?: ArticlePlaceService['places'];
  readAlertSources?: AlertSourceRead;
  situationAccess?: (scope: z.infer<typeof alertSituationSchema>, name: string, allow: boolean) => void;
  situationCheck?: (scope: z.infer<typeof alertSituationSchema>, name: string) => boolean;
}) {
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) { res.status(403).json({ error: 'Alerts belong to the operator, not an agent key.' }); return; }
    next();
  };
  const recent: AlertArticle[] = [];
  const queue: AlertArticle[] = [];
  let scheduled = false, missedPlaces = 0, skipped = 0;
  const drain = async () => {
    // One bounded batch at a time, only while a saved area rule is enabled. Existing text
    // rules continue to work when the local place service cannot answer.
    const scoped = deps.engine.hasSituationRules();
    // A signal is a locator, never a trusted place.
    let batch = queue.splice(0, scoped ? 4 : SLICE).map(({ place: _place, ...item }): AlertArticle => item);
    if (scoped) {
      try {
        if (!deps.places || !deps.readAlertSources) throw Error('World Map place checks are unavailable.');
        const checked = await checkedAlertArticles(batch, { read: deps.readAlertSources, places: deps.places });
        batch = checked.articles;
        missedPlaces += checked.missed;
      } catch { skipped += batch.length; batch = []; }
    } else if (deps.readAlertSources) {
      // News intake signals are sent before the transaction commits. Even
      // text-only rules require the committed, current public edition.
      try { batch = deps.readAlertSources(batch); }
      catch { skipped += batch.length; batch = []; }
    }
    // Recheck once after the asynchronous place read. The bounded batch is
    // evaluated synchronously against this fresh grant snapshot.
    const availableSituations = scoped ? deps.engine.situationRuleAvailability() : undefined;
    for (const item of batch) {
      recent.unshift(item); if (recent.length > RECENT_LIMIT) recent.length = RECENT_LIMIT;
      try { deps.engine.evaluate(item, availableSituations); } catch { skipped++; }
    }
    scheduled = queue.length > 0;
    if (scheduled) setImmediate(drain);
  };
  deps.subscribe(article => {
    if (queue.length < QUEUE_MAX) queue.push(article);
    else skipped++;
    if (!scheduled) { scheduled = true; setImmediate(drain); }
  });
  const fail = (res: Response, error: unknown, fallback: string) => {
    const status = (error as { statusCode?: number })?.statusCode;
    const zodMessage = error instanceof z.ZodError ? error.issues[0]?.message : undefined;
    res.status(zodMessage ? 400 : status && status < 500 ? status : 500).json({ error: zodMessage || (error instanceof Error && status ? error.message : fallback) });
  };
  const state = () => {
    const snapshot = deps.engine.snapshot();
    const problem = [snapshot.problem, skipped ? `${skipped} reports could not be checked since startup.` : '',
      missedPlaces ? `Place checks were unavailable for ${missedPlaces} reports since startup. Text rules were still checked.` : '']
      .filter(Boolean).join(' ') || null;
    return { ...snapshot, problem, ...(deps.personal && deps.judge ? { ranking: { personal: deps.personal.state(), judge: deps.judge.state() } } : {}) };
  };
  const known = (res: Response, id: string) => { if (deps.engine.alert(id)) return true; res.status(404).json({ error: 'That alert is no longer kept.' }); return false; };

  app.get('/api/alerts', deps.read, operatorOnly, (_req, res) => { res.json(state()); });
  app.get('/api/alerts/quality', deps.read, operatorOnly, (req, res) => { res.json(deps.engine.quality(Math.max(1, Math.min(30, Number(req.query.days) || 7)))); });
  app.get('/api/alerts/item/:id', deps.read, operatorOnly, (req, res) => {
    const alert = deps.engine.alert(String(req.params.id));
    if (!alert) { res.status(404).json({ error: 'That alert is no longer kept.' }); return; }
    res.json({ alert, history: deps.engine.history(alert.id, 60) });
  });
  // Coverage Lens (22 Dec 2026): the reports of one alert's story, and which stories have an alert.
  app.get('/api/alerts/item/:id/coverage', deps.read, operatorOnly, async (req, res) => {
    const alert = deps.engine.alert(String(req.params.id));
    if (!alert) { res.status(404).json({ error: 'That alert is no longer kept.' }); return; }
    if (!deps.coverage || (alert.kind === 'dataset' || alert.kind === 'desk')) { res.status(409).json({ error: 'This alert has no news story.' }); return; }
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      // The head of an opened alert asks for the picture only: the newest six of its own reports are read, not the story.
      if (req.query.photo) {
        const photo = (await deps.coverage(alert, lifetime.signal, 6)).find(article => article.image);
        if (!lifetime.signal.aborted) res.json({ photo: photo || null });
        return;
      }
      const articles = await deps.coverage(alert, lifetime.signal);
      if (!lifetime.signal.aborted) res.json({ alertId: alert.id, title: alert.title, articles });
    } catch (error) { if (!lifetime.signal.aborted) fail(res, error, 'The reports of this alert could not be read.'); }
    finally { lifetime.dispose(); }
  });
  app.get('/api/alerts/first-reports', deps.read, operatorOnly, (_req, res) => {
    if (!deps.firstReports) { res.status(503).json({ error: 'First reports are not ready yet.' }); return; }
    res.json(deps.firstReports.state());
  });
  app.get('/api/alerts/stories', deps.read, operatorOnly, (_req, res) => { res.json({ alerts: alertStoryLinks(deps.engine.snapshot().alerts) }); });
  app.post('/api/alerts/situation-access', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    try {
      const input=z.object({confirm:z.literal(true),allow:z.boolean(),name:z.string().trim().min(1).max(80),situation:alertSituationSchema}).strict().parse(req.body);
      if(!deps.situationAccess)throw Object.assign(Error('Situation access is not ready yet.'),{statusCode:503});
      deps.situationAccess(input.situation,input.name,input.allow);
      res.json({ok:true});
    } catch(error) { fail(res,error,'Situation access could not be changed.'); }
  });
  app.post('/api/alerts/situation-check', deps.read, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    try {
      const input=z.object({name:z.string().trim().min(1).max(80),situation:alertSituationSchema}).strict().parse(req.body);
      if(!deps.situationCheck)throw Object.assign(Error('Situation access is not ready yet.'),{statusCode:503});
      res.json({current:deps.situationCheck(input.situation,input.name)});
    } catch(error) { fail(res,error,'The situation could not be checked.'); }
  });
  app.post('/api/alerts/rules', deps.mutate, operatorOnly, express.json({ limit: '32kb' }), (req, res) => {
    try { res.json({ rule: deps.engine.putRule(null, req.body), ...state() }); } catch (error) { fail(res, error, 'The alert could not be saved.'); }
  });
  app.put('/api/alerts/rules/:id', deps.mutate, operatorOnly, express.json({ limit: '32kb' }), (req, res) => {
    if (!deps.engine.rule(String(req.params.id))) { res.status(404).json({ error: 'That alert rule no longer exists.' }); return; }
    try { res.json({ rule: deps.engine.putRule(String(req.params.id), req.body), ...state() }); } catch (error) { fail(res, error, 'The alert could not be saved.'); }
  });
  app.post('/api/alerts/rules/:id/pause', deps.mutate, operatorOnly, (req, res) => {
    if (!deps.engine.pauseSituationRule(String(req.params.id))) { res.status(404).json({ error: 'That linked situation rule is unavailable.' }); return; }
    res.json(state());
  });
  app.delete('/api/alerts/rules/:id', deps.mutate, operatorOnly, (req, res) => {
    if (!deps.engine.deleteRule(String(req.params.id))) { res.status(404).json({ error: 'That alert rule no longer exists.' }); return; }
    res.json(state());
  });
  // Rules of many publishers on one story (23 Dec 2026).
  app.post('/api/alerts/story-rules', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    try { res.json({ storyRule: deps.engine.putStoryRule(null, req.body), ...state() }); } catch (error) { fail(res, error, 'The rule could not be saved.'); }
  });
  app.put('/api/alerts/story-rules/:id', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    if (!deps.engine.storyRule(String(req.params.id))) { res.status(404).json({ error: 'That rule no longer exists.' }); return; }
    try { res.json({ storyRule: deps.engine.putStoryRule(String(req.params.id), req.body), ...state() }); } catch (error) { fail(res, error, 'The rule could not be saved.'); }
  });
  app.delete('/api/alerts/story-rules/:id', deps.mutate, operatorOnly, (req, res) => {
    if (!deps.engine.deleteStoryRule(String(req.params.id))) { res.status(404).json({ error: 'That rule no longer exists.' }); return; }
    res.json(state());
  });
  app.post('/api/alerts/sports-rules', deps.mutate, operatorOnly, express.json({limit:'8kb'}), (req,res) => {
    try { const sportsRule=deps.engine.putSportsRule(null,req.body);void deps.sports?.tick();res.json({sportsRule,...state()}); }
    catch(error) { fail(res,error,'The sports rule could not be saved.'); }
  });
  app.put('/api/alerts/sports-rules/:id', deps.mutate, operatorOnly, express.json({limit:'8kb'}), (req,res) => {
    try { const sportsRule=deps.engine.putSportsRule(String(req.params.id),req.body);void deps.sports?.tick();res.json({sportsRule,...state()}); }
    catch(error) { fail(res,error,'The sports rule could not be saved.'); }
  });
  app.delete('/api/alerts/sports-rules/:id', deps.mutate, operatorOnly, (req,res) => {
    if(!deps.engine.deleteSportsRule(String(req.params.id)))return void res.status(404).json({error:'That sports rule no longer exists.'});res.json(state());
  });
  // Data rules (F-407 A4): a rule is checked against its dataset before it is saved, and becomes a use of the dataset.
  const datasetsOrRefuse = (res: Response) => { if (deps.datasets) return deps.datasets; res.status(503).json({ error: 'Live datasets are not running.' }); return null; };
  app.post('/api/alerts/dataset-rules', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    const datasets = datasetsOrRefuse(res); if (!datasets) return;
    try {
      datasets.check(req.body);
      const rule = deps.engine.putDatasetRule(null, req.body);
      try { datasets.bind(rule); } catch (error) { deps.engine.deleteDatasetRule(rule.id); throw error; }
      res.json({ datasetRule: rule, ...state() });
    } catch (error) { fail(res, error, 'The data rule could not be saved.'); }
  });
  app.put('/api/alerts/dataset-rules/:id', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    const datasets = datasetsOrRefuse(res); if (!datasets) return;
    const before = deps.engine.datasetRule(String(req.params.id));
    if (!before) { res.status(404).json({ error: 'That data rule no longer exists.' }); return; }
    try {
      datasets.check(req.body);
      const rule = deps.engine.putDatasetRule(before.id, req.body);
      datasets.bind(rule);
      res.json({ datasetRule: rule, ...state() });
    } catch (error) { fail(res, error, 'The data rule could not be saved.'); }
  });
  app.delete('/api/alerts/dataset-rules/:id', deps.mutate, operatorOnly, (req, res) => {
    const rule = deps.engine.datasetRule(String(req.params.id));
    if (!rule) { res.status(404).json({ error: 'That data rule no longer exists.' }); return; }
    try { deps.datasets?.unbind(rule); deps.engine.deleteDatasetRule(rule.id); res.json(state()); } catch (error) { fail(res, error, 'The data rule could not be deleted.'); }
  });
  app.post('/api/alerts/dataset-rules/preview', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), async (req, res) => {
    const datasets = datasetsOrRefuse(res); if (!datasets) return;
    try { res.json(await datasets.preview(req.body)); } catch (error) { fail(res, error, 'The data rule could not be checked.'); }
  });
  app.put('/api/alerts/settings', deps.mutate, operatorOnly, express.json({ limit: '16kb' }), (req, res) => {
    try {
      const before = JSON.stringify(deps.engine.settings().judge), next = deps.engine.putSettings(req.body);
      if (JSON.stringify(next.judge) !== before) deps.judge?.settingsChanged();
      res.json(state());
    } catch (error) { fail(res, error, 'The settings could not be saved.'); }
  });
  app.post('/api/alerts/channels', deps.mutate, operatorOnly, express.json({ limit: '8kb' }), (req, res) => {
    try { const channel = deps.engine.addChannel(req.body); res.json({ channel, ...state() }); } catch (error) { fail(res, error, 'The delivery target could not be added.'); }
  });
  app.delete('/api/alerts/channels/:id', deps.mutate, operatorOnly, (req, res) => {
    if (!deps.engine.removeChannel(String(req.params.id))) { res.status(404).json({ error: 'That delivery target cannot be removed.' }); return; }
    res.json(state());
  });
  // A test message to a webhook target, with a sample alert that says it is a test.
  app.post('/api/alerts/channels/:id/test', deps.mutate, operatorOnly, async (req, res) => {
    const channel = deps.engine.channel(String(req.params.id));
    if (!channel || channel.kind !== 'webhook') { res.status(404).json({ error: 'Only a webhook target can be tested.' }); return; }
    const at = new Date().toISOString();
    const sample: Alert = { id: '00000000-0000-4000-8000-000000000000', kind: 'rule', ruleId: null, ruleName: 'Test message', storyId: null, title: 'Test message from God\'s Eye alerts: this target works', topic: null,
      tier: 'digest', score: 0, signals: [{ id: 'title-hit', points: 0, text: 'This is a test sent from Alerts, Delivery.' }], rankingVersion: 'test', sources: [], sourceCount: 0, createdAt: at, updatedAt: at, seen: true, state: 'open', deliveries: [] };
    const result = await deps.delivery.sendTest(sample, channel);
    res.status(result.outcome === 'sent' ? 200 : 502).json(result);
  });
  app.post('/api/alerts/seen', deps.mutate, operatorOnly, express.json({ limit: '32kb' }), (req, res) => {
    const input = seenSchema.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: 'Name the alerts to mark as seen.' }); return; }
    deps.engine.markSeen('all' in input.data ? 'all' : input.data.ids);
    res.json(state());
  });
  app.post('/api/alerts/item/:id/actions', deps.mutate, operatorOnly, express.json({ limit: '4kb' }), (req, res) => {
    const id = String(req.params.id);
    if (!known(res, id)) return;
    const input = actionSchema.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: 'Choose an action.' }); return; }
    try { deps.engine.act(id, input.data.action, { until: input.data.until, note: input.data.note }); deps.memory.queue(id); if (input.data.action !== 'seen' && input.data.action !== 'snoozed') deps.personal?.decided(); res.json({ alert: deps.engine.alert(id), history: deps.engine.history(id, 60), ...state() }); }
    catch (error) { fail(res, error, 'The alert could not be changed.'); }
  });
  app.post('/api/alerts/item/:id/deliver', deps.mutate, operatorOnly, express.json({ limit: '4kb' }), async (req, res) => {
    const id = String(req.params.id);
    if (!known(res, id)) return;
    const refusal=localAlertRefusal(deps.engine.alert(id)!); if (refusal) { res.status(409).json({ error: refusal }); return; }
    const input = deliverSchema.safeParse(req.body);
    if (!input.success || !deps.engine.channel(input.data.channelId)) { res.status(400).json({ error: 'Choose a delivery target.' }); return; }
    const alert = await deps.delivery.deliver(id, input.data.channelId, 'operator');
    deps.memory.queue(id);
    res.json({ alert, history: deps.engine.history(id, 60), ...state() });
  });
  // The window reports a one-click delivery it carried out (an email draft proposed, an agent or Grok opened).
  app.post('/api/alerts/item/:id/delivered', deps.mutate, operatorOnly, express.json({ limit: '4kb' }), (req, res) => {
    const id = String(req.params.id);
    if (!known(res, id)) return;
    const input = doneSchema.safeParse(req.body);
    const channel = input.success ? deps.engine.channel(input.data.channelId) : null;
    if (!input.success || !channel) { res.status(400).json({ error: 'Name the delivery target.' }); return; }
    const refused = localAlertRefusal(deps.engine.alert(id)!) || datasetChannelRefusal(deps.engine.alert(id)?.dataset?.sensitivity, channel.kind);
    if (refused) { res.status(409).json({ error: refused }); return; }
    const alert = deps.engine.recordDelivery(id, { channelId: channel.id, kind: channel.kind, at: new Date().toISOString(), outcome: input.data.outcome, ...(input.data.detail ? { detail: input.data.detail } : {}) }, 'operator');
    deps.memory.queue(id);
    res.json({ alert, history: deps.engine.history(id, 60), ...state() });
  });
  app.post('/api/alerts/preview', deps.mutate, operatorOnly, express.json({ limit: '32kb' }), async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const input = alertRuleInputSchema.parse(req.body);
      let items = recent;
      if (input.situation) {
        if (!deps.places || !deps.readAlertSources) throw Object.assign(Error('World Map place checks are unavailable.'), { statusCode: 409 });
        const checked = await checkedAlertArticles(recent.slice(0, 32), { read: deps.readAlertSources, places: deps.places }, lifetime.signal);
        if (checked.missed) throw Object.assign(Error('Some places could not be checked. Try the preview again.'), { statusCode: 503 });
        items = checked.articles;
      }
      if (!lifetime.signal.aborted) res.json(deps.engine.preview(input, items));
    } catch (error) { if (!lifetime.signal.aborted) fail(res, error, 'The alert could not be checked.'); }
    finally { lifetime.dispose(); }
  });
  app.get('/api/alerts/preview/stories', deps.read, operatorOnly, async (_req, res) => {
    if (!deps.timelines) { res.status(503).json({ error: 'The stories of the last week cannot be read here.' }); return; }
    try { res.json(await deps.timelines()); } catch (error) { console.warn('[Alerts] The stories of the last week could not be read:', error instanceof Error ? error.message : error); res.status(500).json({ error: 'The stories of the last week could not be read.' }); }
  });
  app.post('/api/alerts/write', deps.mutate, operatorOnly, express.json({ limit: '8kb' }), async (req, res) => {
    const owner = new AbortController(); res.on('close', () => { if (!res.writableEnded) owner.abort(); });
    try { res.json(await writeAlertRule(deps.models, req.body, owner.signal)); }
    catch (error) {
      if (owner.signal.aborted) return;
      const status = (error as { status?: number })?.status;
      if (error instanceof z.ZodError) res.status(400).json({ error: 'Say in a few words what you want to know about.' });
      else res.status(status && status >= 400 && status < 600 ? status : 502).json({ error: status && error instanceof Error ? error.message : 'The model did not answer. Your words are kept.' });
    }
  });
  // One open stream per window: a small message for each new or raised alert. No timer: the local connection needs none.
  app.get('/api/alerts/events', deps.read, operatorOnly, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    // Each message carries both counts, so the sidebar and the Feed bell show a new interrupt without the Alerts window.
    const counts = () => ({ unseen: deps.engine.unseen(), unseenInterrupts: deps.engine.unseenInterrupts() });
    res.write(`event: ready\ndata: ${JSON.stringify({ ...counts(), systemNotifications: deps.engine.settings().systemNotifications })}\n\n`);
    const stop = deps.engine.onEvent((event: AlertEvent) => {
      if (event.type === 'updated') { res.write(`event: changed\ndata: ${JSON.stringify({ id: event.alert.id, ...counts() })}\n\n`); return; }
      res.write(`event: alert\ndata: ${JSON.stringify({ type: event.type, id: event.alert.id, tier: event.alert.tier, title: event.alert.title, why: event.alert.signals[0]?.text || '', ruleName: event.alert.ruleName, notifyAt: event.notifyAt, ...counts(), systemNotifications: deps.engine.settings().systemNotifications })}\n\n`);
    });
    // Messages and mail of the hub use the same open line: a browser allows only six to one address.
    const stopHub = onHubEvent(event => { res.write(`event: hub\ndata: ${JSON.stringify(event)}\n\n`); });
    const hub = sharedHub();
    if (hub) res.write(`event: hub\ndata: ${JSON.stringify(hub.ready())}\n\n`);
    // Workflows and automations too: a run that is due, and what changed (21 Dec 2026).
    const stopFlowSignals = onFlowSignals(signal => { res.write(`event: flow\ndata: ${JSON.stringify(signal)}\n\n`); });
    // One coalesced signal per burst from the same revision intake that
    // evaluates alerts. Browser readers resolve current editions themselves.
    let newsTimer: ReturnType<typeof setTimeout> | undefined;
    const stopNews = deps.subscribe(() => {
      if (!newsTimer) {
        newsTimer = setTimeout(() => {
          newsTimer = undefined;
          if (!res.destroyed && !res.writableEnded) res.write('event: news\ndata: {}\n\n');
        }, 15_000);
        newsTimer.unref?.();
      }
    });
    req.on('close', () => { stop(); stopHub(); stopFlowSignals(); stopNews(); clearTimeout(newsTimer); });
  });
}
