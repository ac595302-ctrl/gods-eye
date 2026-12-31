import assert from 'node:assert/strict';
import {
  CONNECTOR_EVIDENCE_PRODUCER_ID,
  CONNECTOR_EVIDENCE_SOURCE_APP,
  ConnectorEvidenceError,
  computeConnectorEvidenceContentRevision,
  createConnectorEvidenceService,
  type ConnectorEvidenceItem,
  type ConnectorEvidenceSourceRecord,
  type ConnectorEvidenceWorldMemoryAuthority,
} from '../src/features/external-apps/server/connectors/connectorEvidenceService';
import type {
  WorldMemoryIngressEnvelopeV2,
  WorldMemoryIngressResponseV2,
  WorldMemoryIngressReceipt,
} from '../src/types/worldMemory';
import type { WorldMemoryProducerPolicy } from '../src/features/unified-memory/runtime/worldMemoryWritePolicy';
import { getWorldMemoryProducerPolicy } from '../src/features/unified-memory/runtime/worldMemoryWritePolicy';

const testPolicy: WorldMemoryProducerPolicy = {
  producerId: CONNECTOR_EVIDENCE_PRODUCER_ID,
  originClass: 'raw_observation',
  projectionPolicy: 'observations_only',
  allowClientSubmission: false,
  maxSourcesPerRequest: 1,
  maxCandidateObjectsPerRequest: 0,
  maxCandidateRelationsPerRequest: 0,
};

class DisposableWorldMemoryAuthority implements ConnectorEvidenceWorldMemoryAuthority {
  readonly envelopes: WorldMemoryIngressEnvelopeV2[] = [];
  readonly rows = new Map<string, ConnectorEvidenceSourceRecord>();
  readonly receipts = new Map<string, WorldMemoryIngressResponseV2>();
  readonly deleteCalls: Array<{ sourceId: string; reason?: string; hard?: boolean }> = [];
  optionsSeen: Array<{ clientSubmission?: boolean } | undefined> = [];

  ingestWorldMemoryEnvelopeV2(envelope: WorldMemoryIngressEnvelopeV2, options?: { clientSubmission?: boolean }): WorldMemoryIngressResponseV2 {
    this.envelopes.push(envelope);
    this.optionsSeen.push(options);
    const delivery = envelope.delivery;
    assert.ok(delivery, 'service must provide a server-derived V2 delivery identity');
    const previous = this.receipts.get(delivery.deliveryKey);
    if (previous) {
      return {
        replayed: true,
        outcome: 'reused',
        receipt: { ...previous.receipt, outcome: 'reused' },
      };
    }
    const packet = envelope.packet;
    this.rows.set(packet.id!, {
      id: packet.id!,
      sourceApp: packet.sourceApp,
      scopeKey: packet.scopeKey || 'global',
      originClass: delivery.originClass,
      projectionPolicy: delivery.projectionPolicy,
      metadata: {
        ...(packet.metadata || {}),
        worldMemoryDelivery: {
          producerId: delivery.producerId,
          originClass: delivery.originClass,
          projectionPolicy: delivery.projectionPolicy,
        },
      },
      deletedAt: null,
    });
    const receipt: WorldMemoryIngressReceipt = {
      id: `wm_receipt_${this.envelopes.length}`,
      idempotencyKey: envelope.idempotencyKey,
      contentHash: delivery.contentRevision,
      deliveryKey: delivery.deliveryKey,
      sourceId: delivery.sourceId,
      contentRevision: delivery.contentRevision,
      policyRevision: delivery.policyRevision,
      sourceRevision: delivery.sourceRevision || null,
      sourceRevisionNumber: delivery.sourceRevisionNumber ?? null,
      generation: delivery.generation,
      outcome: 'created',
      attemptCount: 1,
      producerId: envelope.producerId,
      originClass: envelope.originClass,
      projectionPolicy: 'observations_only',
      status: 'completed',
      sourceIds: [delivery.sourceId],
      effectCounts: { sources: 1, candidateObjects: 0, candidateRelations: 0 },
      createdAt: '2026-09-24T12:00:00.000Z',
      updatedAt: '2026-09-24T12:00:00.000Z',
    };
    const response: WorldMemoryIngressResponseV2 = { replayed: false, outcome: 'created', receipt };
    this.receipts.set(delivery.deliveryKey, response);
    return response;
  }

  listWorldMemorySources(input: { sourceApp?: string | null; scopeKey?: string | null; includeDeleted?: boolean; limit?: number }) {
    const sources = [...this.rows.values()].filter((source) =>
      (!input.sourceApp || source.sourceApp === input.sourceApp)
      && (!input.scopeKey || source.scopeKey === input.scopeKey)
      && (input.includeDeleted || !source.deletedAt));
    return { sources: sources.slice(0, input.limit || 250), total: sources.length };
  }

  getWorldMemorySourceById(sourceId: string) {
    return this.rows.get(sourceId) || null;
  }

  deleteWorldMemorySource(sourceId: string, input: { reason?: string; hard?: boolean } = {}) {
    this.deleteCalls.push({ sourceId, ...input });
    const source = this.rows.get(sourceId);
    if (!source) return false;
    this.rows.set(sourceId, { ...source, deletedAt: '2026-09-24T12:01:00.000Z' });
    return true;
  }

  getWorldMemoryStorageInfo(): {
    encryptionState: 'encrypted' | 'plaintext';
    keySource: 'environment' | 'generated_local_dev_key' | 'unavailable';
  } {
    return { encryptionState: 'encrypted', keySource: 'environment' };
  }
}

const operator = { kind: 'operator' as const };
const testIdentityKey = 'connector-evidence-test-key-material-32-bytes-minimum';

function makeService(
  authority = new DisposableWorldMemoryAuthority(),
  authorizeConnection: (input: { connectionGeneration: string }) => boolean = () => true,
) {
  const service = createConnectorEvidenceService({
    identityKey: testIdentityKey,
    worldMemory: authority,
    authorizeConnection,
    authorizeLifecycleRevocation: () => true,
    getProducerPolicy: () => testPolicy,
  });
  return { service, authority };
}

function item(patch: Partial<ConnectorEvidenceItem> = {}): ConnectorEvidenceItem {
  return {
    connectorId: 'gmail',
    accountId: 'Private.Person@example.test',
    connectionGeneration: 'gmail-connection-1',
    remoteId: 'gmail-message-7',
    title: 'Quarterly planning',
    text: 'Selected plain-text excerpt from the private message.',
    contentFormat: 'text/plain',
    observedAt: '2026-09-24T11:58:00.000Z',
    sourceCreatedAt: '2026-09-23T08:15:00.000Z',
    providerEditedAt: null,
    sourceRevisionNumber: 1,
    author: 'sender@example.test',
    participants: ['Private.Person@example.test', 'sender@example.test'],
    links: ['https://example.test/project?utm_source=mail#details'],
    attachments: [{ filename: 'plan.pdf', contentType: 'application/pdf', sizeBytes: 4096, sha256: 'a'.repeat(64) }],
    sourceUrl: 'https://mail.google.com/mail/u/0/#all/gmail-message-7',
    ...patch,
  };
}

function preview(service: ReturnType<typeof makeService>['service'], current = item(), retention: '30_days' | '1_year' = '30_days') {
  return service.preview({ principal: operator, item: current, retention });
}

function save(service: ReturnType<typeof makeService>['service'], current = item(), retention: '30_days' | '1_year' = '30_days') {
  const reviewed = preview(service, current, retention);
  return service.save({
    principal: operator,
    item: current,
    retention,
    previewDigest: reviewed.previewDigest,
    confirmed: true,
  });
}

function expectEvidenceError(action: () => unknown, code: ConnectorEvidenceError['code']) {
  assert.throws(action, (error: unknown) => error instanceof ConnectorEvidenceError && error.code === code);
}

try {
  {
    const { service, authority } = makeService();
    const current = item();
    const reviewed = preview(service, current);
    assert.equal(authority.envelopes.length, 0, 'preview is read-only and does not submit to World Memory');
    assert.equal(reviewed.selectedText, current.text);
    assert.equal(reviewed.accountId, 'private.person@example.test');
    assert.equal(reviewed.contentRevision, computeConnectorEvidenceContentRevision(current));
    assert.match(reviewed.previewDigest, /^[a-f0-9]{64}$/);
    assert.equal(reviewed.policy.sensitivity, 'restricted', 'Gmail is always restricted regardless of caller hints');
    assert.equal(reviewed.policy.retention, '30_days');
    assert.equal(reviewed.policy.exportPolicy, 'prohibited');
    assert.equal(reviewed.policy.modelProcessing, 'local_only');
    assert.equal(reviewed.policy.automaticModelProcessing, false);
    assert.equal(reviewed.policy.materializeCanonical, false);
    assert.equal(reviewed.policy.automaticEntityCatalogPromotion, false);
    assert.equal(reviewed.policy.automaticNeuralMapPromotion, false);
    assert.equal(reviewed.policy.readerIntelProjection, 'disabled');
    assert.equal(reviewed.policy.automaticReaderIntelProjection, false);
    assert.deepEqual(reviewed.policy.allowedApplications, ['connector-evidence', 'external-apps']);
    assert.deepEqual(getWorldMemoryProducerPolicy(CONNECTOR_EVIDENCE_PRODUCER_ID), {
      producerId: CONNECTOR_EVIDENCE_PRODUCER_ID,
      originClass: 'raw_observation',
      projectionPolicy: 'observations_only',
      allowClientSubmission: false,
      maxSourcesPerRequest: 1,
      maxCandidateObjectsPerRequest: 0,
      maxCandidateRelationsPerRequest: 0,
    });

    const laterObserved = { ...current, observedAt: '2026-09-24T12:30:00.000Z' };
    assert.equal(
      computeConnectorEvidenceContentRevision(laterObserved),
      reviewed.contentRevision,
      'transport/observation time is not part of content revision identity',
    );
  }

  {
    const { service, authority } = makeService();
    const current = item();
    const reviewed = preview(service, current);
    expectEvidenceError(() => service.save({
      principal: operator,
      item: current,
      retention: '30_days',
      previewDigest: reviewed.previewDigest,
      confirmed: false,
    }), 'explicit_confirmation_required');
    expectEvidenceError(() => service.save({
      principal: operator,
      item: { ...current, text: 'Changed after preview.' },
      retention: '30_days',
      previewDigest: reviewed.previewDigest,
      confirmed: true,
    }), 'preview_mismatch');
    expectEvidenceError(() => service.preview({
      principal: { kind: 'agent', grantScope: 'agent:private-mail' },
      item: current,
      retention: '30_days',
    }), 'operator_required');
    assert.equal(authority.envelopes.length, 0, 'invalid, stale, or agent attempts never reach ingress');
  }

  {
    const { service, authority } = makeService();
    const current = item();
    const created = save(service, current);
    assert.equal(created.state, 'created');
    assert.equal(created.materializeCanonical, false);
    assert.equal(created.projectionPolicy, 'observations_only');
    assert.equal(created.canonicalObjectsCreated, 0);
    assert.equal(created.canonicalRelationsCreated, 0);
    assert.equal(authority.optionsSeen[0]?.clientSubmission, false, 'only server-side V2 ingress is used');
    assert.equal(authority.envelopes[0].producerId, CONNECTOR_EVIDENCE_PRODUCER_ID);
    assert.equal(authority.envelopes[0].originClass, 'raw_observation');
    assert.equal(authority.envelopes[0].requestedProjectionPolicy, 'observations_only');
    assert.equal(authority.envelopes[0].delivery?.sourceRevision, created.contentRevision);
    assert.equal(authority.envelopes[0].delivery?.sourceRevisionNumber, 1);
    assert.equal(authority.envelopes[0].delivery?.generation, 0);
    assert.equal(created.automaticReaderIntelProjection, false);

    const packet = authority.envelopes[0].packet;
    assert.equal(packet.sourceApp, CONNECTOR_EVIDENCE_SOURCE_APP);
    assert.equal(packet.sensitivity, 'restricted');
    assert.equal(packet.policy?.retention, '30_days');
    assert.equal(packet.policy?.exportPolicy, 'prohibited');
    assert.equal(packet.policy?.modelProcessing, 'local_only');
    assert.deepEqual(packet.policy?.allowedApplications, ['external-apps']);
    assert.equal(packet.title, 'Saved gmail evidence', 'private subjects never appear in the unencrypted World Memory source row');
    assert.match(packet.text || '', /^\[Connector evidence — explicitly saved; verbatim plain text\]/);
    assert.match(packet.text || '', /Selected plain-text excerpt/);
    assert.equal(Object.hasOwn(packet, 'entities'), false, 'save never submits extracted entities');
    assert.equal(Object.hasOwn(packet.metadata || {}, 'knowledgeExtraction'), false);
    const marker = packet.metadata?.connectorEvidence as Record<string, unknown>;
    assert.equal(marker.identityHash && typeof marker.identityHash, 'string');
    assert.equal(marker.contentRevision, created.contentRevision);
    assert.equal(Object.hasOwn(marker, 'author'), false, 'private provenance is kept with the encrypted source text');
    assert.equal(Object.hasOwn(marker, 'observedAt'), false, 'volatile observation time cannot break semantic replay');
    assert.equal(JSON.stringify(packet.metadata).includes(current.title), false, 'private subjects are not persisted in plaintext metadata');
    assert.equal(JSON.stringify(packet.metadata).includes(current.accountId), false, 'raw Gmail account IDs are not persisted');
    assert.equal(JSON.stringify(packet.metadata).includes(current.remoteId), false, 'raw remote IDs are not persisted');
    assert.equal(JSON.stringify(packet).includes('mail.google.com'), false, 'private Gmail source URLs are not persisted');

    const replay = save(service, current);
    assert.equal(replay.state, 'reused');
    assert.equal(replay.receiptId, created.receiptId);
    assert.equal(authority.envelopes.length, 2, 'retry reaches V2, whose semantic receipt is the replay authority');
  }

  {
    const { service, authority } = makeService();
    const first = save(service, item());
    const otherAccount = save(service, item({ accountId: 'other.person@example.test' }));
    const otherRemote = save(service, item({ remoteId: 'gmail-message-8' }));
    const otherConnector = save(service, item({ connectorId: 'x', accountId: '991234' }));
    const otherGeneration = save(service, item({ connectionGeneration: 'gmail-connection-2' }));
    const edited = save(service, item({ text: 'A genuinely edited message.', sourceRevisionNumber: 2 }));
    assert.equal(new Set([first.sourceId, otherAccount.sourceId, otherRemote.sourceId, otherConnector.sourceId, otherGeneration.sourceId]).size, 5,
      'connector, account, connection generation, and remote ID are all bound into stable source identity');
    assert.equal(edited.sourceId, first.sourceId, 'a content edit remains on the same source identity');
    assert.notEqual(edited.contentRevision, first.contentRevision);
    assert.notEqual(authority.envelopes[0].delivery?.deliveryKey, authority.envelopes[3].delivery?.deliveryKey,
      'a new content revision gets a different V2 delivery identity');
  }

  {
    const { service, authority } = makeService();
    const socialItem = item({
      connectorId: 'x',
      accountId: '991234',
      remoteId: 'tweet-44',
      title: 'Public post',
      text: 'A public post saved only as evidence.',
      sensitivity: 'public',
      participants: ['@public-author'],
      links: [],
      attachments: [],
      sourceUrl: 'https://x.com/public/status/44?tracking=discarded#fragment',
    });
    const socialReceipt = save(service, socialItem);
    const packet = authority.envelopes[0].packet;
    assert.equal(socialReceipt.state, 'created');
    assert.equal(packet.sensitivity, 'public');
    // Owner, 24 Nov 2026: Codex may read a saved public X post when asked, on the research surfaces; it is never exported.
    assert.equal(packet.policy?.modelProcessing, 'allowed');
    assert.equal(packet.policy?.exportPolicy, 'prohibited');
    assert.deepEqual(packet.policy?.allowedApplications, ['external-apps', 'intel-search', 'global-feed', 'stock-desk', 'neural-map', 'world-map', 'article-reader']);
    assert.match(packet.text || '', /Source URL: https:\/\/x\.com\/public\/status\/44/);
    assert.doesNotMatch(packet.text || '', /tracking=discarded|fragment/);
    assert.deepEqual(packet.entities, undefined);
  }

  {
    const authority = new DisposableWorldMemoryAuthority();
    let currentGeneration = 'gmail-connection-1';
    const { service } = makeService(authority, ({ connectionGeneration }) => connectionGeneration === currentGeneration);
    const reviewed = preview(service);
    currentGeneration = 'gmail-connection-2';
    expectEvidenceError(() => service.save({
      principal: operator,
      item: item(),
      retention: '30_days',
      previewDigest: reviewed.previewDigest,
      confirmed: true,
    }), 'connection_changed');
    assert.equal(authority.envelopes.length, 0, 'a reconnect between review and save fails closed');
  }

  {
    const authority = new DisposableWorldMemoryAuthority();
    const service = createConnectorEvidenceService({ identityKey: testIdentityKey, worldMemory: authority,
      getProducerPolicy: () => testPolicy });
    expectEvidenceError(() => service.preview({ principal: operator, item: item(), retention: '30_days' }), 'connection_changed');
    assert.equal(authority.envelopes.length, 0, 'missing connection authorization denies by default');
  }

  {
    const { service, authority } = makeService();
    const first = save(service, item());
    const sibling = save(service, item({ remoteId: 'gmail-message-9' }));
    const revoked = service.revokeItem({
      principal: operator,
    identity: { connectorId: 'gmail', accountId: 'private.person@example.test', connectionGeneration: 'gmail-connection-1', remoteId: 'gmail-message-7' },
      reason: 'source_deleted',
    });
    assert.deepEqual(revoked, { state: 'revoked', sourceId: first.sourceId, replayed: false });
    assert.deepEqual(authority.deleteCalls[0], {
      sourceId: first.sourceId,
      reason: 'connector_evidence_source_deleted',
    });
    assert.equal((authority.deleteCalls[0] as { hard?: boolean } | undefined)?.hard, undefined,
      'evidence revocation must retain the V2 soft-delete tombstone');
    assert.equal(authority.rows.get(first.sourceId)?.deletedAt != null, true);
    assert.equal(authority.rows.get(sibling.sourceId)?.deletedAt, null, 'revocation touches only the exact connector/account/item source');

    const replayedRevoke = service.revokeItem({
      principal: operator,
      identity: { connectorId: 'gmail', accountId: 'PRIVATE.PERSON@example.test', connectionGeneration: 'gmail-connection-1', remoteId: 'gmail-message-7' },
      reason: 'source_deleted',
    });
    assert.deepEqual(replayedRevoke, { state: 'revoked', sourceId: first.sourceId, replayed: true });
    const postRevocationSave = save(service, item());
    assert.equal(postRevocationSave.state, 'revoked', 'a deleted source cannot be silently resurrected by a later save');
    assert.equal(authority.envelopes.length, 2, 'revoked evidence does not re-enter World Memory');
    assert.equal(authority.deleteCalls.length, 1, 'replayed revocation is idempotent');
  }

  {
    const { service, authority } = makeService();
    const created = save(service, item());
    const row = authority.rows.get(created.sourceId)!;
    authority.rows.set(created.sourceId, {
      ...row,
      metadata: { ...row.metadata, worldMemoryDelivery: { producerId: 'other-producer' } },
    });
    expectEvidenceError(() => service.revokeItem({
      principal: operator,
      identity: { connectorId: 'gmail', accountId: 'private.person@example.test', connectionGeneration: 'gmail-connection-1', remoteId: 'gmail-message-7' },
      reason: 'operator_revoked',
    }), 'source_identity_conflict');
    assert.equal(authority.deleteCalls.length, 0, 'the service cannot revoke a source not owned by its V2 producer');
  }

  {
    const { service, authority } = makeService();
    const created = save(service, item());
    const row = authority.rows.get(created.sourceId)!;
    authority.rows.set(created.sourceId, { ...row, scopeKey: 'foreign-scope' });
    expectEvidenceError(() => service.save({
      principal: operator,
      item: item(),
      retention: '30_days',
      previewDigest: preview(service).previewDigest,
      confirmed: true,
    }), 'source_identity_conflict');
    assert.equal(authority.envelopes.length, 1, 'foreign source IDs are not overwritten');
  }

  {
    const authority = new DisposableWorldMemoryAuthority();
    const service = createConnectorEvidenceService({ identityKey: testIdentityKey, worldMemory: authority,
      authorizeConnection: () => true, getProducerPolicy: () => { throw new Error('registry unavailable'); } });
    const current = item();
    expectEvidenceError(() => preview(service, current), 'world_memory_policy_unavailable');
    assert.equal(authority.envelopes.length, 0, 'a missing source-specific V2 policy fails before the authority is called');
  }

  {
    const { service, authority } = makeService();
    const redactedItem = item();
    const expectedRevision = computeConnectorEvidenceContentRevision(redactedItem);
    expectEvidenceError(() => service.preview({
      principal: operator,
      item: { ...redactedItem, contentRevision: '0'.repeat(64) },
      retention: '30_days',
    }), 'invalid_item');
    expectEvidenceError(() => service.preview({
      principal: operator,
      item: { ...redactedItem, visibility: 'removed-at-source' },
      retention: '30_days',
    }), 'source_removed');
    expectEvidenceError(() => service.preview({
      principal: operator,
      item: { ...redactedItem, connectorId: 'reddit' },
      retention: '1_year',
    }), 'invalid_item');
    assert.equal(expectedRevision.length, 64);
    assert.equal(authority.envelopes.length, 0);
  }

  {
    for (const storageStatus of [
      { encryptionState: 'plaintext' as const, keySource: 'unavailable' as const },
      { encryptionState: 'encrypted' as const, keySource: 'generated_local_dev_key' as const },
    ]) {
      const authority = new DisposableWorldMemoryAuthority();
      authority.getWorldMemoryStorageInfo = () => storageStatus;
      const { service } = makeService(authority);
      expectEvidenceError(() => preview(service), 'world_memory_encryption_unavailable');
      assert.equal(authority.envelopes.length, 0,
        'restricted evidence is blocked without encrypted storage and an externally supplied key');
    }
  }

  console.log('connectorEvidenceService: focused evidence identity, preview, ingress, and lifecycle tests passed');
} catch (error) {
  console.error('connectorEvidenceService: focused tests failed');
  throw error;
}
