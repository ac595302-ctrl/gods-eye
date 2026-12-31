import type { ConnectorStore } from './connectorStore';
import type { ConnectorGateway } from './gateway';
import type { GmailActionInput } from './drivers/gmail/gmailAction';
import type { GmailConnectorHost } from './drivers/gmail/gmailHost';
import { ConnectorError } from './types';

type GmailKind = 'send' | 'draft';

/** One compatibility boundary for legacy callers; approval is never a provider effect. */
export class GmailLegacyBridge {
  constructor(
    private readonly gateway: ConnectorGateway,
    private readonly store: ConnectorStore,
    private readonly host: Pick<GmailConnectorHost, 'ensureConnection'>,
  ) {}

  assertEnabled(kind: GmailKind) {
    if (!this.store.isCapabilityEnabled('gmail', `gmail.${kind}`)) {
      throw new ConnectorError('capability_disabled', 'This Gmail capability is disabled. Enable it in connector approvals first.');
    }
  }

  /** Called only for an explicit operator action, never a mission or unattended run. */
  async executeDirect(actor: object, kind: GmailKind, input: GmailActionInput, requestKey: string, signal?: AbortSignal, assertSelection?: () => void) {
    this.gateway.assertOperator(actor);
    assertSelection?.();
    const connected = await this.host.ensureConnection();
    assertSelection?.();
    if (!connected) throw new ConnectorError('not_connected', 'Connect Gmail before sending.');
    this.store.setCapabilityEnabled('gmail', `gmail.${kind}`, true);
    assertSelection?.();
    const result = await this.gateway.executeDirectGmail(actor, kind, input, requestKey, signal);
    return this.outcome(result.approvalId, kind);
  }

  async propose(actor: object, kind: GmailKind, input: GmailActionInput, requestKey: string, assertSelection?: () => void) {
    this.assertEnabled(kind);
    assertSelection?.();
    let connected = false;
    try { connected = Boolean(await this.host.ensureConnection()); }
    catch { /* Connection verification is read-only; no mail action was dispatched. */ }
    assertSelection?.();
    if (!connected) {
      throw new ConnectorError('not_connected', 'Gmail account verification is required.');
    }
    const result = await this.gateway.invoke(actor, `gmail.${kind}`, input, requestKey);
    if (result.status === 'completed') {
      throw new ConnectorError('invalid_output', 'Gmail write bypassed operator approval.');
    }
    return this.outcome(result.approvalId, kind);
  }

  outcome(approvalId: string, kind: GmailKind) {
    const approval = this.store.getApproval(approvalId);
    if (!approval || approval.connectorId !== 'gmail' || approval.operationId !== `gmail.${kind}`) {
      throw new ConnectorError('not_found', 'Gmail approval was not found.');
    }
    const statusUrl = `/api/deliveries/gmail/approvals/${encodeURIComponent(approvalId)}`;
    if (approval.status === 'pending' || approval.status === 'executing') {
      return { httpStatus: 202, body: { status: approval.status === 'pending' ? 'awaiting_approval' : 'executing', approvalId, statusUrl } };
    }
    if (approval.status === 'approved') {
      const result = approval.result as { messageId?: unknown; threadId?: unknown; draftId?: unknown } | undefined;
      if (kind === 'send' && typeof result?.messageId === 'string' && result.messageId.trim()) {
        return { httpStatus: 200, body: { ok: true, status: 'sent', approvalId, messageId: result.messageId,
          ...(typeof result.threadId === 'string' ? { threadId: result.threadId } : {}) } };
      }
      if (kind === 'draft' && typeof result?.draftId === 'string' && result.draftId.trim()) {
        return { httpStatus: 200, body: { ok: true, status: 'draft_saved', approvalId, draftId: result.draftId,
          ...(typeof result.messageId === 'string' ? { messageId: result.messageId } : {}),
          ...(typeof result.threadId === 'string' ? { threadId: result.threadId } : {}) } };
      }
      throw new ConnectorError('invalid_output', 'Approved Gmail operation lacks a verified provider receipt.');
    }
    return { httpStatus: 200, body: { status: approval.status, approvalId,
      ...(approval.failureCode ? { failureCode: approval.failureCode } : {}) } };
  }

  missionApprovalStatus(approvalId: string) {
    const approval = this.store.getApproval(approvalId);
    if (!approval || approval.operationId !== 'gmail.send') {
      return { status: 'unknown_external_outcome' as const, failureCode: 'approval_missing' };
    }
    if (approval.status === 'approved') {
      const result = approval.result as { messageId?: unknown; threadId?: unknown } | undefined;
      if (typeof result?.messageId !== 'string' || !result.messageId.trim()) {
        return { status: 'unknown_external_outcome' as const, failureCode: 'approved_without_receipt' };
      }
      return { status: 'approved' as const, messageId: result.messageId,
        ...(typeof result.threadId === 'string' ? { threadId: result.threadId } : {}) };
    }
    return { status: approval.status,
      ...(approval.failureCode ? { failureCode: approval.failureCode } : {}) };
  }
}
