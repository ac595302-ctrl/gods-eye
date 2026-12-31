import {normalizeCanonicalNewsUrl} from '../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import type {InvestigationContext} from './investigationContext';
import {investigationContextKey,investigationInputs} from './investigationContext';
import {pinnedContextVersion} from './investigationChecks';
export type CapturedSourceReference={location:'same-location'|'same-source';version?:string;unitId?:string;viaArtifact?:string};
/** Exact typed IDs/URLs only. A shared name/topic is not a dependency, and a
 * captured source is not proof that the report's conclusions depend on it. */
export function sameSource(a: InvestigationContext, b: InvestigationContext) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'analytics' && b.kind === 'analytics') return a.sourceId === b.sourceId;
  if (a.kind === 'memory' && b.kind === 'memory') return a.objectId === b.objectId;
  if (a.kind === 'article' && b.kind === 'article') return (normalizeCanonicalNewsUrl(a.url)||a.url) === (normalizeCanonicalNewsUrl(b.url)||b.url);
  return investigationContextKey(a) === investigationContextKey(b);
}
/** A derived input is a recorded dependency, not a guessed name match. */
export function capturedSourceReferences(captured:InvestigationContext,context:InvestigationContext):CapturedSourceReference[]{
 if(context.kind==='artifact'&&captured.kind==='artifact'&&captured.artifactId!==context.artifactId)return (captured.parents||[]).filter(parent=>parent.artifactId===context.artifactId).map(parent=>({location:'same-location',version:parent.artifactRevision,viaArtifact:captured.title}));
 const candidates=context.kind==='artifact'?[captured]:investigationInputs(captured);
 return candidates.filter(value=>sameSource(context,value)).map(value=>({location:investigationContextKey(context)===investigationContextKey(value)?'same-location' as const:'same-source' as const,version:pinnedContextVersion(value),...(value.kind==='analytics'&&value.unitId?{unitId:value.unitId}:{}),...(captured.kind==='artifact'&&context.kind!=='artifact'?{viaArtifact:captured.title}:{})}));
}
