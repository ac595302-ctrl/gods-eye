import { closedPriceBars, type HistoryPacket } from '../../shared/candleEvidence';
import type { Express, RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { invalidateAttention, registerAttentionContributor } from '../../../../platform/memory/server/attention/memoryAttention';
import { getAlcoQuotes } from '../quotes/service';
import { memoryReadHandle, readMarketIssuer, refreshIssuerFilings } from './issuerRoute';
import type { IssuerNewsItem } from './issuerNews';
import { deskPreferenceSchema, type AlertEngine } from '../../../alerts/server/alertEngine';
import { submitMarketAlert } from '../../../alerts/server/deskAlertSources';
import { MAX_MARKET_RULES, currentMarketFiring, marketRuleAttention, MarketRuleRunner, MarketRuleStore, parseRuleInput, RULE_FORMS, type MarketRuleInput } from './marketRules';

/** Terminal alert rules saved in the browser before 24 Nov 2026 ("alco_terminal_alerts"). Price, day change and volume move
 * to server rules; the estimated-flow metrics do not, because estimated flow is not checked in the background. */
type LegacyTerminalRule = { symbol?: unknown; metric?: unknown; comparator?: unknown; threshold?: unknown; enabled?: unknown };
export function legacyTerminalRule(raw: LegacyTerminalRule): { rule: MarketRuleInput; enabled: boolean } | { skipped: string } {
  const symbol = String(raw?.symbol || '').toUpperCase(), metric = String(raw?.metric || '');
  const mapped = metric === 'price' ? 'price' : metric === 'move' ? 'changePct' : metric === 'volume' ? 'volume' : null;
  if (!mapped) return { skipped: `${symbol || 'A rule'} on estimated ${metric === 'shortRatio' ? 'short-volume ratio' : 'institutional flow'}: estimated flow is not checked in the background. Recreate it as a price, day change or volume rule.` };
  try { return { rule: parseRuleInput({ kind: 'quote', symbol, metric: mapped, comparator: raw.comparator === 'below' ? 'below' : 'above', value: raw.threshold }), enabled: raw.enabled !== false }; }
  catch (error) { return { skipped: `${symbol || 'A rule'}: ${error instanceof Error ? error.message : 'not a valid rule.'}` }; }
}

export function registerMarketRuleRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; rules: MarketRuleStore; runner: MarketRuleRunner; alerts?: AlertEngine }) {
  const { rules, runner } = deps;
  const saveRule = (write: () => ReturnType<MarketRuleStore['create']>, raw: unknown) => {
    if (raw === undefined) return write();
    const preference = deskPreferenceSchema.parse(raw);
    const alerts = deps.alerts!;
    let restore: (() => void) | undefined;
    try {
      return rules.withSettings(() => {
        const rule = write();
        const previous = alerts.settings().marketPreferences[rule.id];
        alerts.putMarketPreference(rule.id, preference);
        restore = () => {
          if (previous) alerts.putMarketPreference(rule.id, previous);
          else alerts.deleteMarketPreference(rule.id);
        };
        alerts.flushNow();
        return rule;
      });
    } catch (error) {
      // Restore the in-memory preference too, including on a failed SQLite commit.
      if (restore) { restore(); alerts.flushNow(); }
      throw error;
    }
  };
  const changed = () => { invalidateAttention(); runner.start(); void runner.tick(); };
  const send = (res: any, error: any) => res.status(Number(error?.statusCode) || (error?.name==='ZodError'?400:500)).json({ error: error instanceof Error ? error.message : 'The market rule could not be saved.' });
  app.get('/api/market/rules', deps.read, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json({ rules: rules.list(req.query.symbol ? String(req.query.symbol) : undefined), limit: MAX_MARKET_RULES, forms: RULE_FORMS }); } catch (error) { send(res, error); }
  });
  app.post('/api/market/rules', deps.mutate, (req, res) => {
    if(req.body?.alertPreference!==undefined && /^Bearer gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Alerts belong to the operator.'});
    if(req.body?.alertPreference!==undefined && !deps.alerts)return void res.status(503).json({error:'Alert notification settings are unavailable.'});
    try { const rule = saveRule(() => rules.create(parseRuleInput(req.body)), req.body.alertPreference); changed(); res.status(201).json({ rule }); } catch (error) { send(res, error); }
  });
  app.patch('/api/market/rules/:id', deps.mutate, (req, res) => {
    try {
      const body = req.body || {};
      if(body.alertPreference!==undefined && /^Bearer gek_v1\./i.test(req.get('authorization')||''))return void res.status(403).json({error:'Alerts belong to the operator.'});
      if(body.alertPreference!==undefined && !deps.alerts)return void res.status(503).json({error:'Alert notification settings are unavailable.'});
      const rule = saveRule(() => rules.update(String(req.params.id), {
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(body.rule ? { rule: parseRuleInput(body.rule) } : {}),
      }), body.alertPreference);
      changed(); res.json({ rule });
    } catch (error) { send(res, error); }
  });
  app.delete('/api/market/rules/:id', deps.mutate, (req, res) => {
    try { rules.remove(String(req.params.id)); deps.alerts?.deleteMarketPreference(String(req.params.id)); invalidateAttention(); res.json({ removed: true }); } catch (error) { send(res, error); }
  });
  /** One open stream per window: a small event for each new firing, which the window shows as a notification (F-331).
   * No timer: the local connection needs no keep-alive. */
  app.get('/api/market/rules/events', deps.read, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('event: ready\ndata: {}\n\n');
    const stop = runner.onFire((fired) => { res.write(`event: fired\ndata: ${JSON.stringify(fired)}\n\n`); });
    req.on('close', stop);
  });
  /** One-time move of the Terminal's browser-saved alerts; identical live rules are not created twice. */
  app.post('/api/market/rules/import', deps.mutate, (req, res) => {
    try {
      const incoming = Array.isArray(req.body?.rules) ? req.body.rules.slice(0, MAX_MARKET_RULES) : [];
      const existing = new Set(rules.list().map((rule) => JSON.stringify([rule.kind, rule.symbol, rule.params])));
      const created = [], skipped: string[] = [];
      for (const raw of incoming) {
        const parsed = legacyTerminalRule(raw);
        if ('skipped' in parsed) { skipped.push(parsed.skipped); continue; }
        const { kind, symbol, ...params } = parsed.rule as any;
        if (existing.has(JSON.stringify([kind, symbol, params]))) continue;
        existing.add(JSON.stringify([kind, symbol, params]));
        created.push(rules.create(parsed.rule, 'terminal', parsed.enabled));
      }
      if (created.length) changed();
      res.json({ created, skipped });
    } catch (error) { send(res, error); }
  });
}

/** Wires market rules into the server: the store in the Stock Desk market database, its checks against the free quote
 * service, the shared SEC filings refresh and Memory's issuer news (read in the reader worker), and its items in the one
 * attention list. The runner starts only when rules exist, and its timer never holds the process open. */
export function startMarketRules(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; marketDb: Database.Database; alerts?: AlertEngine; memory: () => IntelRuntimeStore;
  memoryReads: { issuerNews(query: { symbol: string; name?: string }, signal?: AbortSignal): Promise<IssuerNewsItem[]> };
  screen(filters: Record<string, unknown>): Promise<{ symbols: string[]; matched: number; limited: boolean }>;
  /** The charts' own daily price history (source arrays). */
  chart(input: { symbol: string; resolution: 'D'; from: number; to: number }, signal?: AbortSignal): Promise<HistoryPacket> }) {
  const rules = new MarketRuleStore(deps.marketDb), handle = memoryReadHandle(deps.memory);
  const runner = new MarketRuleRunner(rules, {
    quotes: (symbols, signal, issue) => getAlcoQuotes(symbols, signal, issue),
    filings: async (symbol) => (await refreshIssuerFilings(deps.memory, handle, symbol)).filings,
    news: (symbol, signal) => deps.memoryReads.issuerNews({ symbol }, signal),
    screen: (filters) => deps.screen(filters),
    candles: async (symbol, days, signal) => {
      // Whole days, so that repeated checks share the price history's cache.
      const to = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400, raw = await deps.chart({ symbol, resolution: 'D', from: to - days * 86_400, to }, signal);
      return closedPriceBars(raw,symbol,true);
    },
    instrument: (symbol) => { try { return readMarketIssuer(handle(), symbol).instrument?.objectId; } catch { return undefined; } },
  }, invalidateAttention);
  registerAttentionContributor(marketRuleAttention(rules));
  if (deps.alerts) {
    runner.onFire(fired=>{ const rule=rules.get(fired.ruleId); if(rule?.enabled)submitMarketAlert(deps.alerts!,deps.memory(),rule,fired); });
    // The SQL rule state is committed before its alert. Replay a recent last firing without a second notification.
    for(const rule of rules.list()) { const fired=currentMarketFiring(rule);if(fired)try{submitMarketAlert(deps.alerts,deps.memory(),rule,fired,true);}catch{/* The desk rule retains its source status. */} }
  }
  registerMarketRuleRoutes(app, { read: deps.read, mutate: deps.mutate, rules, runner, alerts: deps.alerts });
  if (rules.list().some((rule) => rule.enabled)) runner.start();
  return { rules, runner };
}
