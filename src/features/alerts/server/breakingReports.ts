export { safePublicSocialReport } from "../../../shared/groundReports";
import { groundReportKind, safePublicSocialReport } from '../../../shared/groundReports';
import type { AlertArticle } from './alertRules';
import { publicSituationUrl } from '../../world-map/contracts/situationFilter';

const FRESH_MS = 3 * 3_600_000;
const MARKER = /^(?:\W{0,10})(?:breaking(?: news)?|urgent(?: news)?|just in|news alert|developing)(?:\b|:)/i;
const EVENT = /\b(?:earthquakes?|tsunami|wildfires?|flood(?:s|ing)?|hurricane|tornado|evacuat\w*|power blackout|outage|emergency|explosions?|(?:plane|aircraft|train) crash|shooting|ceasefire|resign\w*|bankrupt\w*|sanctions?|recall|invasion|attack\w*|collapse\w*|deaths?)\b/i;
/** Bounded, deterministic classification of a current public report. A single claim remains source reporting. */
export function breakingReportReason(article: AlertArticle, now: number): string | null {
  const age = now - Date.parse(article.publishedAt || '');
  if (!Number.isFinite(age) || age < -300_000 || age > FRESH_MS || article.privateSourceType || article.modelGenerated || !publicSituationUrl(article.url)) return null;
  const text = `${article.title} ${article.summary}`.slice(0, 2200);
  if (!safePublicSocialReport(text)) return null;
  // An isolated urgent word or a generic alert headline has too little evidence of an event.
  if (text.trim().split(/\s+/).length < 6) return null;
  const kind = groundReportKind(text);
  if (kind) return `Reported ${kind.toLowerCase()}`;
  if (MARKER.test(article.title) && EVENT.test(text)) return 'Breaking news';
  if (EVENT.test(article.title) && /\b(?:declares?|orders?|reports?|confirmed|issues?|announced?|struck|kills?|destroyed|evacuat\w*|collapsed|outbreak)\b/i.test(text)) return 'Breaking news';
  return null;
}
