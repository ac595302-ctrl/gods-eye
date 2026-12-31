import assert from 'node:assert/strict';
import {
  buildHybridMemoryRecord,
  extractCyberFrameworkLabels,
  rankHybridAgentMemories,
  rankHybridMemoryRecords,
  tokenizeMemoryText,
} from '../src/features/unified-memory/runtime/unifiedMemoryEngine';
import { worldMemoryChunkText } from '../src/features/unified-memory/runtime/worldMemoryEngine';
import type { AgentMemory } from '../src/types/intelRuntime';

function memory(overrides: Partial<AgentMemory>): AgentMemory {
  return {
    id: overrides.id || 'mem',
    layer: overrides.layer || 'search_strategy',
    scopeKey: overrides.scopeKey || 'global',
    title: overrides.title || 'memory',
    content: overrides.content || '',
    tags: overrides.tags || [],
    domain: overrides.domain ?? null,
    claimType: overrides.claimType ?? null,
    projectId: overrides.projectId ?? null,
    sourceRunIds: overrides.sourceRunIds || [],
    sourceAuditIds: overrides.sourceAuditIds || [],
    confidence: overrides.confidence ?? 0.7,
    useCount: overrides.useCount ?? 1,
    successCount: overrides.successCount ?? 0,
    failureCount: overrides.failureCount ?? 0,
    pinned: overrides.pinned ?? false,
    archived: overrides.archived ?? false,
    containsAuthenticatedContent: overrides.containsAuthenticatedContent ?? false,
    expiresAt: overrides.expiresAt ?? null,
    createdAt: overrides.createdAt || new Date(0).toISOString(),
    updatedAt: overrides.updatedAt || new Date(0).toISOString(),
  };
}

assert.ok(tokenizeMemoryText('automobile supplier incident').includes('car'));

const supplierMemory = memory({
  id: 'mem_supplier',
  title: 'TSMC supplier disruption playbook',
  content: 'When a vendor incident affects Apple, pivot through supplier relationships, SEC disclosures, and logistics constraints.',
  tags: ['supply-chain', 'AAPL'],
  domain: 'financial',
  claimType: 'relationship',
  successCount: 3,
  useCount: 4,
});

const genericMemory = memory({
  id: 'mem_generic',
  title: 'Generic greeting preference',
  content: 'Keep short casual greetings friendly and concise.',
  tags: ['style'],
  layer: 'user_preference',
  confidence: 0.8,
});

const record = buildHybridMemoryRecord(supplierMemory);
assert.ok(record.nodes.some((node) => node.label === 'Apple' || node.label === '$AAPL' || node.label === 'AAPL'));
assert.ok(record.edges.some((edge) => edge.relation === 'claim_type'));
assert.deepEqual(extractCyberFrameworkLabels('MITRE ATT&CK Atomic tests with CIS benchmarks and replay oracle'), [
  'MITRE ATT&CK',
  'Atomic Red Team',
  'CIS Benchmarks',
  'Verification Oracle',
]);

const ranked = rankHybridAgentMemories({
  query: 'Which company supplier or vendor risk could affect $AAPL?',
  memories: [genericMemory, supplierMemory],
  limit: 2,
});

assert.equal(ranked[0].memory.id, 'mem_supplier');
assert.ok(ranked[0].vectorScore > 0);
assert.ok(ranked[0].graphScore > 0);

const materializedRanked = rankHybridMemoryRecords({
  query: 'authorized pentest verified oracle cve',
  records: [
    buildHybridMemoryRecord(genericMemory),
    buildHybridMemoryRecord(memory({
      id: 'mem_cyber',
      title: 'Cyber verification policy',
      content: 'Authorized pentest findings stay candidate until a safe replay oracle or authoritative CVE advisory verifies them.',
      tags: ['MITRE ATT&CK', 'OWASP'],
      domain: 'cybersecurity',
      claimType: 'security_finding',
      confidence: 0.88,
    })),
  ],
});
assert.equal(materializedRanked[0].memory.id, 'mem_cyber');
assert.ok(materializedRanked[0].graphScore > 0);

const shortQueryRanked = rankHybridMemoryRecords({
  query: 'go',
  records: [
    buildHybridMemoryRecord(memory({
      id: 'mem_pinned_ops',
      title: 'Pinned operational playbook',
      content: 'Unrelated long-form content that does not share tokens with the short query.',
      pinned: true,
      confidence: 0.92,
      successCount: 6,
      useCount: 7,
    })),
  ],
  limit: 3,
});
assert.ok(shortQueryRanked.length >= 1, 'short queries should fall back to operational-tier memory ranking');

const jsonPayload = `{"records":[${Array.from({ length: 1200 }, (_, index) => `{"id":${index},"value":"dense-json-record"}`).join(',')}]}`;
const jsonChunks = worldMemoryChunkText(jsonPayload, 6000);
assert.ok(jsonChunks.length >= 2, 'dense JSON should produce multiple chunks');

console.log('Unified memory engine tests passed.');
