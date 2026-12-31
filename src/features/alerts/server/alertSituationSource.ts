import { z } from 'zod';
import { sameCanonicalSourceVersions } from '../../../shared/canonicalParentPins';
import { sourcePolicyExpiry } from '../../../platform/memory/adapter/sourcePolicy';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryPolicyEnvelope } from '../../../types/worldMemory';
import { readCoverageWatch } from '../../world-map/server/situationEvidence';
import type { AlertSituation } from '../shared/alertTypes';
import type { Alert } from '../shared/alertTypes';
import type { AlertArticle } from './alertRules';

type Owner = Pick<IntelRuntimeStore, 'parentRecordPolicies' | 'getWorldMemorySourceById' | 'readMemoryRecord'>;
export type SituationSourceRef = Pick<AlertSituation, 'viewId' | 'parent'>;
const sceneSchema = z.object({ scene: z.object({ name: z.string().min(1).max(80), savedAt: z.string().datetime(),
  watch: z.object({ createdAt: z.string().datetime(), revisedAt: z.string().datetime().optional(), checkedAt: z.string().datetime().optional(),
    verified: z.array(z.object({ at: z.string().datetime() })).max(24) }) }) });

/** Matching a saved filter is background processing. It needs the explicit Alerts
 * grant on the exact live source, not a grant inferred from a local map action. */
export function situationSourceAvailable(scope: SituationSourceRef, owner: Owner, now = Date.now(), requireAlerts = true): boolean {
  try {
    const pin = scope.parent, ref = pin?.sources[0];
    if (!pin || !ref || pin.sources.length !== 1 || ref.sourceId !== 'wm_app_data_world-map-views_' + scope.viewId) return false;
    const [parent] = owner.parentRecordPolicies([pin.objectId]);
    if (!parent?.live || parent.revision !== pin.revision || !sameCanonicalSourceVersions(pin.sources, parent.sources) ||
        !['public', 'internal'].includes(parent.sensitivity)) return false;
    const source = owner.getWorldMemorySourceById(ref.sourceId);
    const policy = source?.metadata.policyEnvelope as WorldMemoryPolicyEnvelope | undefined;
    if (!source || source.deletedAt || source.quarantineStatus !== 'clear' || source.contentHash !== ref.version ||
        source.sourceApp !== 'world-map-views' || source.sourceKind !== 'app_data' || source.metadata.privateTurn === true ||
        !['public', 'internal'].includes(source.sensitivity) || !policy || policy.version !== 1 ||
        policy.approvedBy !== 'server_policy_v1' || !Number.isFinite(Date.parse(policy.approvedAt)) ||
        !['public', 'internal'].includes(policy.sensitivity) || !Array.isArray(policy.allowedApplications) ||
        (requireAlerts && !policy.allowedApplications.includes('alerts')) || !['indefinite', '1_year', '30_days'].includes(policy.retention) ||
        (policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt)))) return false;
    const expires = sourcePolicyExpiry(policy);
    return !expires || Date.parse(expires) > now;
  } catch { return false; }
}

/** At creation/update, bind the submitted filter to the actual retained payload.
 * A copied name, timestamp or client-provided area is not authority. */
export function situationSourceMatches(scope: AlertSituation, name: string, owner: Owner, requireAlerts = true): boolean {
  try {
    if (!situationSourceAvailable(scope, owner, Date.now(), requireAlerts)) return false;
    const pin = scope.parent!, ref = pin.sources[0];
    const record = owner.readMemoryRecord({ id: pin.objectId, sourceId: ref.sourceId, payloadNamespace: 'saved-file-' + ref.version });
    const watch = readCoverageWatch({ objectId: pin.objectId, sourceId: ref.sourceId, version: ref.version }, record);
    if (!watch || JSON.stringify(watch.words) !== JSON.stringify(scope.words) ||
        JSON.stringify(watch.place) !== JSON.stringify(scope.place) ||
        JSON.stringify(watch.additionalPlaces) !== JSON.stringify(scope.additionalPlaces) ||
        (['north', 'south', 'east', 'west'] as const).some(edge => watch.area[edge] !== scope.area[edge])) return false;
    const payload = record?.sourceData as { content?: { data?: unknown }; data?: { content?: { data?: unknown } } } | null;
    const parsed = sceneSchema.safeParse(payload?.content?.data ?? payload?.data?.content?.data ?? payload?.data);
    if (!parsed.success || parsed.data.scene.name !== name) return false;
    const scene = parsed.data.scene, times = [scene.savedAt, scene.watch.createdAt, scene.watch.revisedAt, scene.watch.checkedAt,
      ...scene.watch.verified.map(mark => mark.at)].flatMap(value => value ? [Date.parse(value)] : []);
    return Math.max(...times) === scope.revision;
  } catch { return false; }
}

/** A local operator's explicit choice applies to one confirmed source. The
 * Memory owner commits the policy within this same snapshot, so an edit or
 * withdrawal cannot slip between the check and the grant. */
export function setSituationAlertsAccess(scope: AlertSituation, name: string, allow: boolean, owner: IntelRuntimeStore): void {
  owner.withWorldMemoryReadSnapshot(() => {
    if (!scope.parent || !situationSourceMatches(scope, name, owner, false))
      throw Object.assign(Error('The situation changed or is unavailable. Review it in World Map before changing Alerts access.'), { statusCode: 409 });
    owner.setWorldViewAlertsAccess(scope.parent, allow);
    if (allow && !situationSourceMatches(scope, name, owner))
      throw Object.assign(Error('Alerts access could not be confirmed. The existing policy was preserved.'), { statusCode: 409 });
  });
}

/** A place match is evidence of one article edition. If any retained report
 * or match no longer names the current approved article, keep the alert but
 * do not display that old evidence as current. */
export function situationAlertArticlesAvailable(alert: Alert, read: (inputs: readonly AlertArticle[]) => AlertArticle[]): boolean {
  try {
    const pinned = alert.situationMatches?.some(match => !!match.parent) || alert.sources.some(source => !!source.situation?.parent);
    if (!pinned) return true;
    const versions = new Map<string,string>();
    const refs = [...alert.sources.map(source => ({ id:source.articleId, version:source.revisionId })),
      ...(alert.situationMatches || []).filter(match => !!match.parent).map(match => ({ id:match.place.articleId, version:match.place.revisionId }))];
    if (!refs.length || refs.length > 200) return false;
    for (const ref of refs) {
      if (!/^news_article_[\w.-]{1,100}$/.test(ref.id) || !/^news_revision_[\w.-]{1,100}$/.test(ref.version) ||
          (versions.has(ref.id) && versions.get(ref.id)!==ref.version)) return false;
      versions.set(ref.id,ref.version);
    }
    const entries=[...versions.entries()];
    const current=read(entries.map(([articleId,revisionId]) => ({articleId,revisionId,title:'',publisher:'',summary:'',publishedAt:null,url:'',topic:null})));
    return current.length===entries.length && current.every((row,index) =>
      row.articleId===entries[index][0] && row.revisionId===entries[index][1]);
  } catch { return false; }
}
