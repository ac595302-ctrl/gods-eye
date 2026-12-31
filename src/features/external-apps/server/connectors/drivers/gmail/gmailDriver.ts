import { SchemaValidationError, type RuntimeSchema } from '../../schema';
import { ConnectorNoEffectError, type ConnectorDriver, type OperationContext } from '../../types';
import { gmailActionPreview, prepareGmailAction, type GmailActionInput, type PreparedGmailAction } from './gmailAction';

export interface GmailExecutionResult {
  messageId?: string;
  threadId?: string;
  draftId?: string;
}

export interface GmailExecutor {
  /** The host must recheck the bound connection after token refresh and immediately before the provider request. */
  execute(action: PreparedGmailAction, context: OperationContext): Promise<GmailExecutionResult>;
}

const FIELDS = new Set([
  'kind', 'to', 'cc', 'bcc', 'subject', 'html', 'text', 'attachments',
  'draftId', 'threadId', 'inReplyTo', 'references', 'sourceType', 'missionId', 'runId',
]);
const ATTACHMENT_FIELDS = new Set(['filename', 'contentType', 'data']);

function actionSchema(kind: 'send' | 'draft'): RuntimeSchema<PreparedGmailAction> {
  return {
    parse(value, path = '$') {
      if (!value || typeof value !== 'object' || Array.isArray(value)
        || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
        throw new SchemaValidationError(path, 'must be a plain object.');
      }
      const input = value as Record<string, unknown>;
      const extra = Object.keys(input).find((key) => !FIELDS.has(key));
      if (extra) throw new SchemaValidationError(`${path}.${extra}`, 'is not allowed.');
      if (input.kind !== undefined && input.kind !== kind) throw new SchemaValidationError(`${path}.kind`, `must be ${kind}.`);
      for (const field of ['to', 'cc', 'bcc'] as const) {
        if (input[field] !== undefined && (!Array.isArray(input[field]) || input[field].some((item) => typeof item !== 'string'))) {
          throw new SchemaValidationError(`${path}.${field}`, 'must be an array of addresses.');
        }
      }
      for (const field of ['subject', 'html', 'text', 'draftId', 'threadId', 'inReplyTo', 'references', 'sourceType', 'missionId', 'runId'] as const) {
        if (input[field] !== undefined && typeof input[field] !== 'string') {
          throw new SchemaValidationError(`${path}.${field}`, 'must be a string.');
        }
      }
      if (input.attachments !== undefined) {
        if (!Array.isArray(input.attachments)) throw new SchemaValidationError(`${path}.attachments`, 'must be an array.');
        for (const [index, item] of input.attachments.entries()) {
          if (!item || typeof item !== 'object' || Array.isArray(item)
            || (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)) {
            throw new SchemaValidationError(`${path}.attachments[${index}]`, 'must be a plain object.');
          }
          const attachment = item as Record<string, unknown>;
          const extraAttachmentField = Object.keys(attachment).find((key) => !ATTACHMENT_FIELDS.has(key));
          if (extraAttachmentField) throw new SchemaValidationError(`${path}.attachments[${index}].${extraAttachmentField}`, 'is not allowed.');
          if (typeof attachment.filename !== 'string' || typeof attachment.data !== 'string'
            || (attachment.contentType !== undefined && typeof attachment.contentType !== 'string')) {
            throw new SchemaValidationError(`${path}.attachments[${index}]`, 'must have a filename and base64 data.');
          }
        }
      }
      return prepareGmailAction({ ...(input as unknown as GmailActionInput), kind });
    },
  };
}

function resultSchema(kind: 'send' | 'draft'): RuntimeSchema<GmailExecutionResult> {
  return { parse(value, path = '$') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SchemaValidationError(path, 'must be an object.');
    const result = value as Record<string, unknown>;
    if ((kind === 'send' && (typeof result.messageId !== 'string' || !result.messageId.trim()))
      || (kind === 'draft' && (typeof result.draftId !== 'string' || !result.draftId.trim()))
      || (result.messageId !== undefined && typeof result.messageId !== 'string')
      || (result.threadId !== undefined && typeof result.threadId !== 'string')
      || (result.draftId !== undefined && typeof result.draftId !== 'string')) {
      throw new SchemaValidationError(path, 'must contain provider message/draft identifiers.');
    }
    return { ...(typeof result.messageId === 'string' ? { messageId: result.messageId } : {}),
      ...(typeof result.threadId === 'string' ? { threadId: result.threadId } : {}),
      ...(typeof result.draftId === 'string' ? { draftId: result.draftId } : {}) };
  } };
}

/** Unmounted until legacy Gmail routes, Mission Control, and the approval UI are cut over as one release. */
export class GmailConnectorDriver implements ConnectorDriver {
  readonly id = 'gmail';
  readonly capabilities: ConnectorDriver['capabilities'];
  readonly operations: ConnectorDriver['operations'];

  constructor(
    private readonly executor: GmailExecutor,
    readDriver?: Pick<ConnectorDriver, 'id' | 'capabilities' | 'operations'>,
  ) {
    if (readDriver && readDriver.id !== this.id) throw new Error('Gmail read operations must use the Gmail connector identity.');
    const writeCapabilities: ConnectorDriver['capabilities'] = [
      { id: 'gmail.send', connectorId: 'gmail', requiredScopes: [], requiredScopeAnyOf: [
        'https://www.googleapis.com/auth/gmail.send', 'https://mail.google.com/',
      ] },
      { id: 'gmail.draft', connectorId: 'gmail', requiredScopes: [], requiredScopeAnyOf: [
        'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.modify', 'https://mail.google.com/',
      ] },
    ];
    const capabilities = [...(readDriver?.capabilities || []), ...writeCapabilities];
    if (new Set(capabilities.map((capability) => capability.id)).size !== capabilities.length) {
      throw new Error('Gmail read and write drivers declare duplicate capabilities.');
    }
    const writes = (['send', 'draft'] as const).map((kind) => ({
      id: `gmail.${kind}`,
      connectorId: this.id,
      capabilityId: `gmail.${kind}`,
      kind: 'write' as const,
      approval: 'operator' as const,
      title: kind === 'send' ? 'Send Gmail message' : 'Create or update Gmail draft',
      maxInputBytes: 12 * 1024 * 1024,
      input: actionSchema(kind),
      output: resultSchema(kind),
      approvalPreview: gmailActionPreview,
      run: async (action: PreparedGmailAction, context: OperationContext) => {
        try { context.assertCurrentConnection(); }
        catch { throw new ConnectorNoEffectError('connection_changed'); }
        return this.executor.execute(action, context);
      },
    }));
    const operations = [...(readDriver?.operations || []), ...writes];
    if (new Set(operations.map((operation) => operation.id)).size !== operations.length) {
      throw new Error('Gmail read and write drivers declare duplicate operations.');
    }
    this.capabilities = capabilities;
    this.operations = operations;
  }
}
