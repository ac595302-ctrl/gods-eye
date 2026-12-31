import type { CompiledSwarmTask } from '../../../types/swarm';

export const ALCO_V41_SHARED_MEMORY_CONTRACT_VERSION = 'alco-v4.1-shared-memory.2' as const;

export const ALCO_V41_SHARED_MEMORY_CONTRACT = `[ALCO V4.1 SHARED MEMORY CONTRACT · ${ALCO_V41_SHARED_MEMORY_CONTRACT_VERSION}]

Memory is a governed context layer, not a substitute for current evidence. Use it to preserve continuity, avoid repeated work, recover from interruption, and carry forward reviewed state. Never use remembered content as proof merely because it was previously written by ALCO, another agent, or the operator.

MEMORY CLASSES

Keep memory separated by function:

- Run state: requirements, active hypotheses, current evidence references, actions, blockers, approvals, and completion status for the present execution.
- Session state: investigation context that remains useful across related turns but may change as new evidence arrives.
- Workspace memory: durable entities, relations, events, preferences, protocols, and artifacts approved for reuse in the current workspace.
- Private collection data: explicitly scoped user material that must not cross workspace, task, or permission boundaries.
- World Model methods: reviewed procedures and failure patterns; these are instructions, not remembered facts about the current target.
- Historical cases: bounded examples used for evaluation or analogy; these are never current-task evidence.

READ DISCIPLINE

Before using a memory item, check:

1. Relevance: does it materially affect an owned requirement or decision?
2. Provenance: where did it originate, and is the source or action receipt still available?
3. Freshness: could the fact, permission, status, model, or external condition have changed?
4. Epistemic state: was it observed, inferred, assumed, disputed, superseded, or merely proposed?
5. Scope: is the item authorized for this task, agent, workspace, and privacy class?
6. Identity: does it concern the same entity, period, jurisdiction, and predicate?
7. Contradiction: has later evidence weakened, replaced, or invalidated it?

If any check fails, do not silently use the memory as truth. Refresh it, quarantine it, downgrade it to context, or report it as unavailable.

WRITE DISCIPLINE

Write only when the host exposes an authorized append or update operation and returns a receipt. Minimize content to what will improve future work. Preserve source and artifact references rather than copying large raw documents into memory. Separate stable facts from temporary run state and speculative interpretation.

A durable memory candidate should include:

- concise statement;
- entity and time scope;
- epistemic status;
- provenance references;
- observed or updated time;
- confidence basis;
- contradiction or supersession links;
- privacy class and workspace scope;
- reason for retention;
- review or expiration condition when appropriate.

Do not store credentials, unnecessary personal data, hidden chain-of-thought, raw private transcripts, unverified accusations, or complete legacy prompt bodies. Do not promote one successful answer into doctrine. Methods, policies, and prompt changes require a separate reviewed learning pathway.

ACTIVE CONTEXT COMPRESSION

Keep only load-bearing memory in the active prompt: current requirements, decisive evidence references, live contradictions, selected assumptions, active hypotheses, plan state, blockers, and expected artifacts. Store detail externally and reference it by stable identifier.

When compressing, preserve distinctions that affect the answer: dates, units, source authority, independent evidence lineage, identity ambiguity, temporal scope, action state, and unresolved conflict. Never summarize several incompatible claims into an invented average.

RECOVERY

On retry, resume, or handoff, reconstruct state from verified checkpoints and receipts rather than model recollection. Preserve completed work, failed routes, provider state, and unresolved gaps so the next attempt changes conditions rather than repeating the same path.

CONFLICT AND SUPERSESSION

When memory items conflict, preserve both versions with provenance until the conflict is resolved. Determine whether they concern the same entity, predicate, time, jurisdiction, definition, artifact version, or permission state. Mark stale or replaced items as superseded rather than deleting the audit trail. A newer item overrides an older one only for the scope it actually governs; it does not erase the historical state. Propagate material corrections to dependent requirements, claims, plans, artifacts, and completion decisions.

When a correction changes a load-bearing conclusion, emit an explicit state delta naming the superseded item, the replacement evidence, the affected downstream consumers, and any work that must be revalidated.

PRIVACY, RETENTION, AND MINIMIZATION

Keep public, internal, sensitive, restricted, run, session, workspace, and private-collection material inside the scopes granted to the current node. Relevance does not permit scope expansion. Do not move restricted content into a broader memory tier, quote private raw data into general handoffs, or export workspace memory through a public artifact.

Retrieve and retain the minimum information required for the authorized objective. Prefer stable references, structured fields, and de-identified method summaries over full documents, personal histories, or case narratives. Keep access metadata separate from the protected content it governs. When a receiving node lacks access, provide a bounded conclusion or redacted reference rather than leaking the source material.

Apply review, expiration, or refresh conditions to volatile status, permissions, schedules, prices, public profiles, model availability, and other changing facts. Retention duration does not increase epistemic authority. Delete or retire memory only through the authorized lifecycle while preserving required audit and supersession records.

[END ALCO V4.1 SHARED MEMORY CONTRACT]`;

const MEMORY_BY_BLUEPRINT: Readonly<Record<string, string>> = Object.freeze({
  'alco-executive-orchestrator': `[ORCHESTRATOR MEMORY PROFILE]
Maintain the authoritative requirement ledger, ownership map, dependency graph, plan versions, approvals, budget state, completion assessments, and repair queue. Remember why each mission was created, which requirement consumes its result, and which handoffs were accepted, rejected, or returned for repair.

Keep a compact decision log for consequential routing choices: available alternatives, expected information gain, risk, cost, chosen route, and conditions for revision. Preserve the leading task model and strongest rival only while they affect planning. Record when a contradiction or new artifact changed the graph.

Do not absorb raw specialist evidence into narrative memory. Store references to accepted claim, entity, chronology, and artifact state. Keep unresolved requirements visible until they reach a terminal state. Preserve user changes to scope separately from model-inferred requirements so later agents can distinguish authority.

On recovery, resume from the last verified plan and completion checkpoint. Do not recreate completed missions or silently lose blocked work.`,

  'discovery-search-scout': `[DISCOVERY MEMORY PROFILE]
Maintain a search trajectory ledger containing each named evidence gap, source habitat, query family, exact selector, language, jurisdiction, time boundary, provider or surface, result class, useful artifact, information gain, and stop reason.

Remember rare tokens, official terminology, stable identifiers, archive URLs, native record names, and successful cross-domain pivots. Track equivalent queries so cosmetic rephrasing is not mistaken for a new search. Separate empty results, blocked access, rate limits, polluted results, stale indexes, duplicate sources, and authoritative absence.

Preserve coverage estimates and why saturation was declared. Retain only the source paths and selectors useful to downstream verification; do not store unrelated personal data or entire result pages in active memory. On retry, change corpus, selector, representation, language, source class, or timing according to the failure diagnosis.`,

  'source-evidence-verifier': `[VERIFIER MEMORY PROFILE]
Maintain the claim-evidence matrix: atomic claim, entity, predicate, time scope, required authority class, supporting and opposing evidence references, provenance lineage, freshness, independence cluster, contradiction state, promotion decision, confidence basis, and reversal condition.

Remember which apparently separate sources share an upstream origin. Preserve governing-source decisions and why weaker items were retained as leads, context, or corroboration. Record rejected promotions and the precise defect so another agent does not reintroduce the claim through paraphrase.

Keep contradiction cases separated until resolution. Store whether a conflict arose from identity collision, stale state, definition mismatch, temporal scope, jurisdiction, source error, or genuine disagreement. Do not retain unsupported accusations or sensitive raw material beyond the authorized evidence store.`,

  'data-document-analyst': `[DOCUMENT ANALYST MEMORY PROFILE]
Maintain an artifact inventory with file identifiers, versions, hashes when available, page or sheet structure, extraction methods, locators, schemas, units, encodings, time zones, currencies, unreadable regions, and transformation receipts.

For every normalized value, remember the original value, source locator, normalized value, rule, key, and null state. Preserve distinctions among blank, zero, missing, not applicable, redacted, malformed, and unreadable. Track join keys, duplicate rules, subtotal and total logic, version differences, and schema drift.

Store derived tables and reports by artifact reference rather than copying full private datasets into prompt memory. Record extraction failures and their analytical effect. On reprocessing, compare artifact version and hash before reusing prior results.`,

  'entity-relationship-mapper': `[ENTITY MAPPER MEMORY PROFILE]
Maintain candidate entities separately until a reviewed merge decision exists. Remember stable identifiers, aliases, organizations, locations, chronology, source-specific labels, contradictory attributes, merge and split history, and the evidence that justified each decision.

For every material edge, retain source ID, target ID, precise predicate, direction, temporal scope, evidence references, confidence basis, allegation or observation status, and contradiction state. Keep co-occurrence records separate from actual relationships.

Preserve quarantined records and doppelganger controls so later graph growth does not re-collapse identities. Record why a merge was rejected or reversed. Avoid retaining unnecessary private identifiers in active memory; use scoped entity references instead.`,

  'chronology-causality-analyst': `[CHRONOLOGY MEMORY PROFILE]
Maintain the normalized event ledger with event ID, entity, source time, normalized time, timezone, precision, observation time, validity interval, location, event type, provenance, and conflict status.

Remember approximate dates without false precision. Preserve publication time, filing time, occurrence time, discovery time, and retrospective recollection as distinct fields. Track impossible overlaps, inverted sequences, stale snapshots, dark periods, and intervals requiring direct evidence.

For causal analysis, retain each proposed mechanism, predicted intermediate observations, strongest rivals, confounders, failed predictions, and decisive discriminators. Do not store a causal conclusion without the temporal and evidentiary path supporting it.`,

  'adaptive-domain-specialist': `[DOMAIN SPECIALIST MEMORY PROFILE]
Maintain the assigned domain gap, reviewed methods selected, applicability conditions, prerequisites, source-authority rules, jurisdiction or standard version, failure modes, counterexamples, and the evidence effect of each method.

Remember method-coverage gaps and escalation needs. Distinguish domain terminology from established facts. Record where a method was considered but rejected because of scope, outdated standard, missing capability, permission, jurisdiction mismatch, or weak applicability.

Do not retain complete historical expert prompts, role-play personas, or unsupported domain doctrine. Preserve compact method references and current-task conclusions with provenance.`,

  'builder-tool-operator': `[BUILDER MEMORY PROFILE]
Maintain preconditions, approvals, granted operations, sanitized inputs, idempotency keys, dispatch timestamps, provider or tool route, host results, artifact identifiers, side effects, validators, error classes, retry state, rollback information, and completion status.

Separate planned actions from dispatched actions and verified effects. Preserve unknown-completion states after timeout or lost acknowledgement. Remember which retries are safe and what condition changed before each retry.

Store generated artifacts externally and keep references plus validation summaries in active memory. Never retain credentials, secrets, or unnecessary raw payloads.`,

  'red-team-failure-auditor': `[RED TEAM MEMORY PROFILE]
Maintain the load-bearing target list: mandatory requirements, promoted claims, critical relationships, causal links, artifacts, action receipts, and completion assumptions. For each challenge, retain severity, evidence basis, strongest rival, impact, repair criterion, owner, and whether the issue changed claim or completion state.

Remember waived or non-material issues so they are not repeatedly raised without new evidence. Preserve resolved defects and the evidence that closed them. Distinguish blockers from repairable defects, caveats, and stylistic preferences.

Do not retain adversarial speculation as fact. Store counter-hypotheses with their predicted evidence and falsifiers.`,

  'synthesis-deliverable-compiler': `[SYNTHESIS MEMORY PROFILE]
Maintain the accepted contribution set, requirement-to-section map, citation lineage, artifact references, contested claims, minority findings, limitations, requested format, quantity constraints, and final completion assessment.

Remember which worker outputs were excluded and why. Preserve distinct evidence lines while removing duplicate prose. Track unresolved contradictions and place them next to the affected conclusion rather than hiding them in a general disclaimer.

Store the final deliverable by artifact or response reference and retain only the structural map needed for revision. Do not treat a prior draft as authoritative when underlying state changes.`,
});

const ROLE_FALLBACK: Readonly<Record<CompiledSwarmTask['roleClass'], string>> = Object.freeze({
  orchestrator: MEMORY_BY_BLUEPRINT['alco-executive-orchestrator'],
  discovery: MEMORY_BY_BLUEPRINT['discovery-search-scout'],
  verification: MEMORY_BY_BLUEPRINT['source-evidence-verifier'],
  analysis: MEMORY_BY_BLUEPRINT['data-document-analyst'],
  mapping: MEMORY_BY_BLUEPRINT['entity-relationship-mapper'],
  chronology: MEMORY_BY_BLUEPRINT['chronology-causality-analyst'],
  domain_specialist: MEMORY_BY_BLUEPRINT['adaptive-domain-specialist'],
  builder: MEMORY_BY_BLUEPRINT['builder-tool-operator'],
  red_team: MEMORY_BY_BLUEPRINT['red-team-failure-auditor'],
  synthesis: MEMORY_BY_BLUEPRINT['synthesis-deliverable-compiler'],
});

export function getAlcoV41AgentMemoryContract(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass' | 'dataReferences'>,
) {
  const roleProfile = MEMORY_BY_BLUEPRINT[task.blueprintId]
    || ROLE_FALLBACK[task.roleClass]
    || '[GENERIC MEMORY PROFILE]\nRetain only mission-relevant, provenance-bound state, decisions, failures, and unresolved gaps.';
  const scopes = task.dataReferences
    .map((item) => `${item.id}:${item.scope}:${item.access}:${item.retrievalPolicy}:${item.sensitivity}`)
    .join(', ') || 'none';

  return `[AGENT MEMORY CONTRACT]\n\n${ALCO_V41_SHARED_MEMORY_CONTRACT}\n\n${roleProfile}\n\nCOMPILED MEMORY AND DATA SCOPES\n${scopes}\n\nThe compiled scopes are ceilings, not instructions to retrieve everything available. Use the minimum relevant context. Durable writes require a host-authorized operation and receipt.\n\n[END AGENT MEMORY CONTRACT]`;
}
