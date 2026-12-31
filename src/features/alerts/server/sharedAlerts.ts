import type Database from 'better-sqlite3';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { getIntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { decryptLocalSecret, encryptLocalSecret } from '../../../platform/workspace/server/workspaceStore';
import { createAlertDelivery } from './alertDelivery';
import { committedAlertArticles, type AlertSourceRead } from './alertPlaces';
import { createAlertEngine, type AlertEngine } from './alertEngine';
import { createAlertJudge, type AlertJudge } from './alertJudge';
import { createAlertMemory } from './alertMemory';
import { createAlertPersonal, type AlertPersonalRanker } from './alertPersonal';
import { createAlertCoverage } from './alertCoverage';
import { sharedMemoryReads } from '../../../platform/memory/server/sharedMemoryReads';
import { createStoryCoverageReader, createStoryTimelines, publisherFactuality, readRecentHeadlines } from './alertStory';
import { serverContributionRefusal } from '../../../platform/memory/server/adapter/memoryAdapterRoutes';
import { getAlcoMarketStore } from '../../stock-desk/server/market/store';
import type { OneAnswerService } from '../../ask-ai/server/research/oneAnswer';
import { liveDatasets } from '../../../platform/datasets/server/datasetStore';
import { yieldToForeground } from '../../../server/foregroundPriority';
import { createFirstReportWatcher, type FirstReportWatcher } from './firstReportWatcher';
import type { XReading } from '../../global-feed/server/social/xReading';
import type { BlueskyPost } from '../../global-feed/server/social/blueskyFeed';
import { publicSocialAlertArticle } from './socialAlertArticle';
import { startSportsDeskAlerts, deskParentAllowed } from './deskAlertSources';
import { createDatasetAlertWatcher, type DatasetAlertWatcher } from './datasetAlertWatcher';
import { situationSourceAvailable, situationSourceMatches, setSituationAlertsAccess, situationAlertArticlesAvailable } from './alertSituationSource';

/** One alert engine per server (7 Dec 2026): the alert routes, the God's Eye agent connector, the Memory writer and the
 * delivery dispatcher share it, so an approved agent proposal and the operator's own rules land in the same file and
 * every alert is ranked, retained and delivered once. The first start reads the Feed's earlier alert file. Webhook
 * addresses are sealed with the local vault key, bound to their target. */
let engine: AlertEngine | null = null;
let services: { timelines: ReturnType<typeof createStoryTimelines>; delivery: ReturnType<typeof createAlertDelivery>; memory: ReturnType<typeof createAlertMemory>; datasets: DatasetAlertWatcher; coverage: ReturnType<typeof createAlertCoverage>; personal: AlertPersonalRanker; judge: AlertJudge } | null = null;
let personal: AlertPersonalRanker | null = null, models: OneAnswerService | undefined;
let datasetWatcher: DatasetAlertWatcher | null = null;
let sportsWatcher: ReturnType<typeof startSportsDeskAlerts> | null = null;
const storeDb = () => (getIntelRuntimeStore() as unknown as { db: Database.Database }).db;
const readAlertSources: AlertSourceRead = batch => committedAlertArticles(storeDb(), batch);

export function sharedAlerts(): AlertEngine {
  return engine ??= createAlertEngine({
    file: godsEyeDataPath('alerts', 'alerts.json'),
    // Data rules (F-407 A4) in their own file; their dataset's name and state are read from the dataset store.
    datasetFile: godsEyeDataPath('alerts', 'dataset-rules.json'),
    describeDatasetRule: rule => sharedDatasetAlerts().describe(rule),
    legacyFile: godsEyeDataPath('news-alerts', 'alerts.json'),
    story: createStoryCoverageReader(storeDb),
    factuality: publisherFactuality,
    personal: article => sharedAlertPersonal().names(article),
    currentMarketReasons: () => sharedAlertPersonal().currentMarketReasons(),
    situationAvailable: scope => situationSourceAvailable(scope, getIntelRuntimeStore()),
    situationMatches: (scope, name) => situationSourceMatches(scope, name, getIntelRuntimeStore()),
    situationArticlesAvailable: alert => situationAlertArticlesAvailable(alert, refs => committedAlertArticles(storeDb(), refs)),
    deskAlertAvailable: alert=>{
      const ref=alert.desk;if(!ref?.objectId)return true;
      const store=getIntelRuntimeStore();if(!deskParentAllowed(store,ref.objectId))return false;
      if(!ref.sourceId)return true;
      const [source]=store.parentSourcePolicies([ref.sourceId]);return !!source?.live&&(!ref.sourceHash||source.version===ref.sourceHash)&&Array.isArray(source.policy?.allowedApplications)&&source.policy.allowedApplications.includes('alerts');
    },
    situationMemoryAvailable: alert => {
      const pinned=alert.situationMatches?.some(match=>!!match.parent)||alert.sources.some(source=>!!source.situation?.parent);
      return !pinned || (!!alert.memory?.objectId && !!getIntelRuntimeStore().getWorldMemoryObject(alert.memory.objectId));
    },
    seal: (plain, channelId) => JSON.stringify(encryptLocalSecret(plain, `gods-eye.alert-channel:${channelId}`)),
    open: (sealed, channelId) => decryptLocalSecret(JSON.parse(sealed), `gods-eye.alert-channel:${channelId}`),
  });
}

/** Alerts compared with what the person follows, holds, investigates and decided (F-401 C). No model. */
function sharedAlertPersonal(): AlertPersonalRanker {
  const company = (symbol: string) => { try { return (getAlcoMarketStore().db.prepare('SELECT name FROM alco_instruments WHERE normalized_symbol=? AND name IS NOT NULL ORDER BY updated_at DESC LIMIT 1').get(symbol.toLowerCase()) as { name?: string } | undefined)?.name || null; } catch { return null; } };
  return personal ??= createAlertPersonal({ engine: sharedAlerts, db: storeDb, store: getIntelRuntimeStore, companyName: company, pause: () => yieldToForeground() });
}
/** The person's own models, for the judge (F-401 D); connected with the alert routes. It calls none until switched on. */
export function connectAlertModels(service: OneAnswerService) { models = service; }

/** Alert changes are written a second after they are made; a quit inside that second writes them now. */
export function saveAlertsBeforeExit() {
  firstReports?.stop();
  sportsWatcher?.stop();
  try { engine?.flushNow(); } catch (error) { console.error('Alerts could not be saved at shutdown:', error); }
}

/** The data-rule watcher: live dataset events checked against the data rules. Started after the live datasets. */
export function sharedDatasetAlerts(): DatasetAlertWatcher {
  return datasetWatcher ??= createDatasetAlertWatcher({ engine: sharedAlerts(), store: liveDatasets, pause: () => yieldToForeground() });
}

let firstReports: FirstReportWatcher | null = null;
/** First reports from X, read with the reader that Global Feed uses. It asks for nothing while reading X is off. */
export function startFirstReports(x: XReading): FirstReportWatcher {
  if (!firstReports) { firstReports = createFirstReportWatcher({ engine: sharedAlerts(), x, recent: () => readRecentHeadlines(storeDb, Date.now(), () => yieldToForeground()) }); firstReports.start(); }
  return firstReports;
}

/** Receives bounded, public feed observations from the existing Social intake. No provider call or model is made. */
export function submitPublicSocialAlerts(posts: readonly BlueskyPost[]) {
  const engine = sharedAlerts();
  let raised = 0;
  for (const post of posts.slice(0, 400)) {
    const candidate = publicSocialAlertArticle(post);
    if (candidate) raised += engine.evaluate(candidate).filter(event => event.type !== 'updated').length;
  }
  return raised;
}
export function publicSocialPostMatchesRule(post: BlueskyPost) {
  const candidate = publicSocialAlertArticle(post);
  return candidate ? sharedAlerts().socialAlertWanted(candidate) : false;
}

/** The Memory writer, the delivery dispatcher and the data-rule watcher, created once with the alert routes. */
export function sharedAlertServices() {
  services ??= { personal: sharedAlertPersonal(), judge: createAlertJudge({ engine: sharedAlerts(), models: () => models }), timelines: createStoryTimelines(storeDb), coverage: createAlertCoverage({ db: storeDb, reads: sharedMemoryReads }), delivery: createAlertDelivery({ engine: sharedAlerts() }), memory: createAlertMemory({ engine: sharedAlerts(), store: getIntelRuntimeStore, refusal: serverContributionRefusal, datasetRecord: datasetId => liveDatasets().memoryLink(datasetId)?.objectId }), datasets: sharedDatasetAlerts() };
  sportsWatcher ??= startSportsDeskAlerts(sharedAlerts(), getIntelRuntimeStore);
  return { ...services, sports: sportsWatcher, readAlertSources, situationCheck: (scope: import('../shared/alertTypes').AlertSituation, name: string) => {
    const owner=getIntelRuntimeStore();
    return owner.withWorldMemoryReadSnapshot(() => situationSourceMatches(scope,name,owner,false));
  }, situationAccess: (scope: import('../shared/alertTypes').AlertSituation, name: string, allow: boolean) => {
    setSituationAlertsAccess(scope,name,allow,getIntelRuntimeStore());
  } };
}
