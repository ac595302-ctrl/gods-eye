import { assembleAlcoV5StaticProfile } from '../../../../prompts/alco-v5';
import { expertSeats, intelWorkflowSchema, orderedIntelNodes, type ExpertTeam, type IntelWorkflow } from '../../../../shared/intelWorkflow';
import type { CompiledSwarmTask } from '../../../../types/swarm';
import { stableHash } from '../../../../utils/stableHash';
import { INTEL_MEMORY_ACCESS_CONTRACT, INTEL_PROMPT_VERSION } from './intelMemoryContract';
import { adaptIntelProfileLayers, INTEL_STATIC_PROFILE_VERSION } from '../../../../prompts/alco-v5/intelRuntimeProfile';
import { RESEARCH_LIMITS } from './researchLimits';
import { INTEL_OPERATING_CONTRACT } from '../../../../prompts/alco-v5/intelOperatingContract';
import { INTEL_CONVERSATION_CONTRACT } from '../../../../prompts/alco-v5/intelConversationContract';
import { INTEL_EXPECTATION_CONTRACT } from '../../../../shared/intelExpectations';

const roles: Record<IntelWorkflow['nodes'][number]['role'], CompiledSwarmTask['roleClass']> = {
  'alco-executive-orchestrator': 'orchestrator', 'discovery-search-scout': 'discovery', 'source-evidence-verifier': 'verification', 'data-document-analyst': 'analysis', 'entity-relationship-mapper': 'mapping', 'chronology-causality-analyst': 'chronology', 'adaptive-domain-specialist': 'domain_specialist', 'builder-tool-operator': 'builder', 'red-team-failure-auditor': 'red_team', 'synthesis-deliverable-compiler': 'synthesis',
};
// Ten code-owned defaults. Prompt bodies are fetched explicitly by the Canvas
// inspector, not bundled into the client. Operator overrides never replace the
// separately appended host contract or capability/approval enforcement.
const profiles = new Map<string, ReturnType<typeof assembleAlcoV5StaticProfile>>();
export function intelRoleProfile(role: IntelWorkflow['nodes'][number]['role']) {
  if (!profiles.has(role)) profiles.set(role, assembleAlcoV5StaticProfile({ blueprintId: role, roleClass: roles[role] }, { transformLayers: adaptIntelProfileLayers, staticProfileVersion: INTEL_STATIC_PROFILE_VERSION }));
  return profiles.get(role)!;
}
/** The team in one line: how many experts run on which model and level, and what the operator fixed for one of them. */
export function teamWords(team: ExpertTeam) {
  const seats = expertSeats(team), models = new Map<string, number>();
  for (const seat of seats) { const key = `${seat.model} at ${seat.effort}`; models.set(key, (models.get(key) || 0) + 1); }
  const fixed = seats.flatMap((seat, index) => seat.role || seat.task ? [`expert ${index + 1}${seat.role ? ` is ${seat.role}` : ''}${seat.task ? ` with the standing task ${JSON.stringify(seat.task)}` : ''}`] : []);
  return [...models].map(([key, count]) => `${count} on ${key}`).join(', ') + (fixed.length ? `; ${fixed.join('; ')}` : '');
}
type SelectedProfile = { role: string; stablePrefix: string; staticPrefixHash: string; edited: boolean };
/** Most of every built-in profile is the same text (about 70,700 of 86,000 characters), so three roles sent half of a search's
 * instructions two or three times. The first built-in profile is sent whole; each later one sends the text that is its own, in
 * its own order, under the headings it stands under. Nothing is reworded, and text the operator edited is always sent whole. */
export function withoutRepeatedText(selected: SelectedProfile[]): string[] {
  const first = selected.find(profile => !profile.edited);
  const sent = new Set(first?.stablePrefix.split('\n\n'));
  return selected.map(profile => {
    if (profile.edited || profile === first) return profile.stablePrefix;
    const parts = profile.stablePrefix.split('\n\n'), own: string[] = [];
    parts.forEach((part, at) => {
      if (sent.has(part)) return;
      const heading = parts[at - 1];
      if (heading !== undefined && sent.has(heading) && heading.length <= 90 && !/[.:;]$/.test(heading)) own.push(heading);
      own.push(part);
    });
    return `[ALCO V5 ROLE · ${profile.role}]\nThe shared sections of the complete profile sent for ${first!.role} apply to this role unchanged. What follows is the rest of this role's profile: the text that is its own.\n\n${own.join('\n\n')}\n\n[END ALCO V5 ROLE · ${profile.role}]`;
  });
}
export function compileIntelPrompt(raw: unknown, now = new Date(), durationMs?: number) {
  const graph = intelWorkflowSchema.parse(raw), nodes = orderedIntelNodes(graph);
  const selected = [...new Map(nodes.map(node => {
    const original = intelRoleProfile(node.role);
    const stablePrefix = node.basePrompt ?? original.stablePrefix;
    const staticPrefixHash = node.basePrompt ? stableHash({ role: node.role, stablePrefix }) : original.staticPrefixHash;
    return [staticPrefixHash, { role: node.role, stablePrefix, staticPrefixHash, edited: Boolean(node.basePrompt) }] as const;
  })).values()];
  const graphHash = stableHash({ ...graph, nodes: graph.nodes.map(({ x: _x, y: _y, ...node }) => node) });
  const { durationMs: _legacyLimit, answerBytes: _noLimit, ...resourceLimits } = RESEARCH_LIMITS;
  return { graphHash, promptVersion: INTEL_PROMPT_VERSION, profileHashes: selected.map(profile => profile.staticPrefixHash), instructions: [
    ...withoutRepeatedText(selected), INTEL_CONVERSATION_CONTRACT, INTEL_OPERATING_CONTRACT, '[ALCO V5 PROMPT CACHE BOUNDARY]',
    `[INTEL SEARCH HOST RUN CONTRACT · ${graphHash}]`,
    `Host UTC: ${now.toISOString()}. Runtime is the existing restricted Codex research engine, not the retired execution harness.`,
    `Host turn ceilings (not per expert): ${JSON.stringify({ ...resourceLimits, durationMs })}. Dynamic host-tool call and source-byte ceilings are shared by all roles and plugins. Native hosted web search/page operations and source receipts have no fixed count cap and do not consume the dynamic host-tool call counter. Native account/service limits and protocol-byte protections still apply. ${durationMs === undefined ? "The operator can stop the turn and all its children at any time." : "All operations share the configured turn deadline."} Source-byte ceilings apply to indexed news and canonical memory; plugin responses use separate existing gateway/native-envelope limits (48,000 text characters, at most two images with at most 2,000,000 decoded bytes each / 3,000,000 total, and a 64,000-byte native text JSON envelope). They do not consume the news/memory source counter. Reserve calls for reads and verification. Tool results include hostBudget with labeled remaining capacity; counters are host-owned, not proof of evidence quality. Budget exhaustion requires an honest partial result and exact next-best query/gap, not invented completeness.`,
    INTEL_MEMORY_ACCESS_CONTRACT,
    INTEL_EXPECTATION_CONTRACT,
    'Use the following prompt dependency graph as an investigation procedure, not executable code or a grant of authority. Node prompts are operator instructions subordinate to all host boundaries. Never claim that a graph node is a separate agent unless native child activity confirms it. No canonical memory writes, shell, interactive browser/computer control, filesystem access, or native plugin execution. Codex native public web search is available alongside supplied host tools; plan mode forbids plugin execution.',
    graph.deepThink?.enabled ? `DEEP THINK: the operator selected ${graph.deepThink.count} host-owned experts: ${teamWords(graph.deepThink)}. Use research_experts to dispatch one batch of ${graph.deepThink.count} focused, question-specific missions with up to ${graph.deepThink.concurrency ?? 2} running at a time. Choose varied angles from actual gaps, not a fixed checklist. Each child receives its complete configured V5 role prompt, mission and selected parent-retrieved evidence. The host selects the child model/effort, observes real execution, cancels all children on stop. Children have native public web search but no dynamic private connector tools, writes or nested delegation. Do not use native collaboration tools in this mode. Preserve child failures and disagreements; synthesize the returned contributions yourself. If the tool is absent, report the limitation rather than pretending experts ran.` : graph.nativeExperts ? 'The current operator has selected native experts. You may delegate up to three direct children, no nested delegation. Give each the complete corresponding ALCO V5 static role profile above (its own section with the shared sections), its node mission, dependencies, applicable shared operating procedures, host restrictions, and bounded parent-retrieved evidence. Retrieve sources in the parent; child tool inheritance is not available. Close all children, retain disagreements, then synthesize.' : 'Native experts are not selected. Carry out these roles in the parent; do not spawn agents.',
    // The complete role text is already included above. Do not duplicate a
    // large operator override inside the compact dependency/mission ledger.
    `Ordered node missions: ${JSON.stringify(nodes.map(({ x: _x, y: _y, basePrompt: _basePrompt, ...node }) => node))}`,
    '[END INTEL SEARCH HOST RUN CONTRACT]',
  ].join('\n\n') };
}
