import { lazy } from '../../../platform/lazyView';
import type { WidgetId } from './widgetLayout';
/** Factories load compact feature-owned components only, never a full route/window. */
export const widgetRegistry = {
  'for-you': { title: 'For You', app: 'global-feed', description: 'The day’s first stories for your topics', chrome: 'feature', views: false, component: lazy(() => import('../../global-feed/widgets/ForYouSignalsWidget')) },
  memory: { title: 'Memory', app: 'files', description: 'The people, companies, places and stories that grew most today', chrome: 'feature', component: lazy(() => import('../../unified-memory/widgets/MemoryPulseWidget')) },
  'memory-days': { title: 'Memory in figures', app: 'files', description: 'New records of 30 days, what waits for review and unread alerts', chrome: 'feature', views: false, component: lazy(() => import('../../unified-memory/widgets/MemoryDaysWidget')) },
  videos: { title: 'Videos', app: 'global-feed', description: 'The newest videos from the channels you choose, played here', chrome: 'feature', component: lazy(() => import('../../global-feed/widgets/VideosWidget')) },
  'world-map': { title: 'World Map', app: 'world-map', description: 'The places with the most stories today, and your saved news layers', chrome: 'feature', component: lazy(() => import('../../world-map/widgets/MapWidget')) },
  situation: { title: 'Situation', app: 'world-map', description: 'The area you watch in World Map, your answer and your latest checks', chrome: 'feature', component: lazy(() => import('../../world-map/widgets/SituationWidget')) },
  attention: { title: 'Needs attention', app: 'files', description: 'Records that wait for your decision, or that changed', chrome: 'feature', component: lazy(() => import('../../unified-memory/widgets/AttentionWidget')) },
  today: { title: 'The week ahead', app: 'alco', description: 'Company reports, official releases, automations and predictions by day', chrome: 'feature', component: lazy(() => import('./TodayWidget')) },
  watchlist: { title: 'Watchlist', app: 'alco', description: 'The largest moves among the symbols you follow', chrome: 'feature', component: lazy(() => import('../../stock-desk/widgets/WatchlistWidget')) },
  opened: { title: 'Recently opened', app: 'global-feed', description: 'The articles you opened last', chrome: 'feature', component: lazy(() => import('../../global-feed/widgets/RecentlyOpenedWidget')) },
  workspace: { title: 'Goals & notes', app: 'notepad', description: 'Your goals and your latest notes', chrome: 'feature', views: false, component: lazy(() => import('../../notepad/widgets/WorkspaceWidget')) },
  reasoning: { title: 'Research', app: 'intel-search', description: 'Your last questions, and a line to ask the next one', chrome: 'feature', component: lazy(() => import('../../intel-search/widgets/ReasoningWidget')) },
  radio: { title: 'Radio', app: 'global-feed', description: 'Your stations and news stations that are on air', chrome: 'feature', component: lazy(() => import('../../global-feed/widgets/RadioWidget')) },
  predictions: { title: 'Predictions', app: 'predictions', description: 'Your open predictions, the nearest date first', chrome: 'feature', component: lazy(() => import('../../predictions/widgets/DuePredictionsWidget')) },
  'report-studio': { title: 'Report Studio', app: 'report-studio', description: 'The reports you worked on last', component: lazy(() => import('../../report-studio/widgets/ReportsWidget')) },
  gmail: { title: 'Gmail', app: 'flash-wire', description: 'The newest mail of your connected mailbox', chrome: 'feature', views: false, component: lazy(() => import('../../external-apps/widgets/GmailWidget')) },
  'global-feed': { title: 'Global Feed', app: 'global-feed', description: 'The newest world headlines', component: lazy(() => import('../../global-feed/widgets/NewsWidget')) },
  'neural-map': { title: 'Neural Map', app: 'neural-map', description: 'One record of Memory and what it is linked to', component: lazy(() => import('../../neural-map/widgets/GraphWidget')) },
  'intel-search': { title: 'Intel Search', app: 'intel-search', description: 'Your last questions, and a line to ask the next one', component: lazy(() => import('../../intel-search/widgets/ResearchWidget')) },
  goals: { title: 'Goals', app: 'notepad', description: 'Your goals alone, without notes', component: lazy(() => import('../../notepad/widgets/GoalsWidget')) },
  'external-apps': { title: 'Inbox', app: 'flash-wire', description: 'New mail and messages of your connected apps', chrome: 'feature', component: lazy(() => import('../../external-apps/widgets/ActivityWidget')) },
  'investigation-context': { title: 'Investigation context', app: 'intel-search', description: 'The sources you pinned, with the exact place in each file', component: lazy(() => import('../../investigations/widgets/InvestigationWidget').then(module => ({ default: module.ContextWidget }))) },
  'investigation-questions': { title: 'Investigation questions', app: 'intel-search', description: 'The open questions of a saved investigation', component: lazy(() => import('../../investigations/widgets/InvestigationWidget').then(module => ({ default: module.QuestionsWidget }))) },
  'investigation-changes': { title: 'Evidence checks', app: 'intel-search', description: 'Checks if a pinned file changed since you used it', component: lazy(() => import('../../investigations/widgets/InvestigationWidget').then(module => ({ default: module.ChangesWidget }))) },
} satisfies Record<WidgetId, { title: string; app: string; description: string; chrome?: 'feature'; /** false: the component has one view, so the edit line offers no choice. */ views?: false; component: unknown }>;
