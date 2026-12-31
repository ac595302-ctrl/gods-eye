import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { SourcePolicy } from '../../../../platform/memory/adapter/sourcePolicy';
import { PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE } from '../../../../shared/researchMemory';
import type { PrivatePluginResult } from './pluginGateway';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const grantIdentity = (serverId: string, generation: string) => digest(['research-plugin-grant/v1', serverId, generation]);
export const researchPluginGrantSource = (serverId: string, generation: string) => 'wm_research_plugin_grant_' + grantIdentity(serverId, generation).slice(0, 40);

export function revokeResearchPluginGeneration(memory: IntelRuntimeStore, serverId: string, generation: string) {
  memory.revokeResearchPluginGrant(researchPluginGrantSource(serverId, generation));
}

export function retainResearchPluginResult(memory: IntelRuntimeStore, read: PrivatePluginResult, policy: SourcePolicy): string | null {
  const grantId = researchPluginGrantSource(read.serverId, read.generation);
  const grantVersion = grantIdentity(read.serverId, read.generation);
  if (!memory.getWorldMemorySourceById(grantId)) {
    const metadata = { privateTurn: true, researchPluginGrant: true };
    const title = 'Private plugin connection';
    memory.commitResearchMemoryRecord({
      identity: grantVersion, contentHash: grantVersion, kind: 'source', relations: [],
      packet: { id:grantId, title, sourceApp:'research', sourceKind:'intel_run', scopeKey:'plugin-grant',
        text:'Permission for results saved under this plugin connection.', sensitivity:'sensitive',
        policy:{ ...policy, retention:'indefinite', allowedApplications: undefined }, metadata },
      object: { canonicalKey:'retained-research:'+grantVersion, kind:'evidence', subtype:'research_plugin_grant',
        displayLabel:title, sensitivity:'sensitive', epistemicClass:'observed_evidence', metadata },
    });
  }
  const grant = memory.getWorldMemorySourceById(grantId);
  if (!grant || grant.deletedAt || grant.quarantineStatus !== 'clear') return null;
  const json = JSON.stringify({ tool: read.tool, output: read.output });
  const bytes = Buffer.from(json);
  if (bytes.length > 8 * 1024 * 1024) throw Error('The reviewed plugin result exceeds the private original capacity.');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const application = policy.allowedApplications?.[0] || '';
  const identity = digest(['research-plugin-result/v1', grantId, read.callId, application, sha256]);
  const objectId = 'wmobj_research_' + identity.slice(0, 32);
  const sourceId = 'wm_research_plugin_result_' + identity.slice(0, 40);
  const previous = memory.getWorldMemorySourceById(sourceId);
  if (previous) return previous.deletedAt || !memory.getWorldMemoryObject(objectId) ? null : sourceId;
  const title = ('Plugin result · ' + read.tool).slice(0, 180);
  const description = 'The reviewed result supplied to the research turn. Provider omissions and truncation are preserved in its receipt.';
  const metadata = { originSourceId:sourceId, originSurface:application, privateTurn:true, privateOriginal:true,
    originalSha256:sha256, researchPluginGrantSourceId:grantId,
    parentRecords:[{sources:[{sourceId:grantId,version:grant.contentHash}]}] };
  memory.commitResearchMemoryRecord({
    identity, contentHash:sha256, kind:'source', relations:[],
    packet: { id:sourceId,title,sourceApp:'research',sourceKind:'intel_run',scopeKey:application,
      text:description,sensitivity:'sensitive',policy,metadata },
    object:{ id:objectId,canonicalKey:'retained-research:'+identity,kind:'evidence',subtype:'research_plugin_result',
      displayLabel:title,description,sensitivity:'sensitive',epistemicClass:'observed_evidence',metadata },
    privateOriginal:{ namespace:PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE, body:{
      schema:'gods-eye.private-research-original/v1',title,mime:'text/plain',sha256,bytes:bytes.length,base64:bytes.toString('base64'),
    } },
  });
  return sourceId;
}
