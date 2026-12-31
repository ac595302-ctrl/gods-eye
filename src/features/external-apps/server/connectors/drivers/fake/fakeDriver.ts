import { arraySchema, booleanSchema, numberSchema, objectSchema, SchemaValidationError, stringSchema } from '../../schema';
import { ConnectorError, ConnectorNoEffectError } from '../../types';
import type { ConnectorDriver, ConnectorOperation } from '../../types';

const searchInput = objectSchema({ query: stringSchema({ minLength: 1, maxLength: 400 }) });
const countOutput = {
  parse(value: unknown, path = '$') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SchemaValidationError(path, 'must be an object.');
    const output = value as Record<string, unknown>;
    const count = numberSchema({ integer: true, min: 0 }).parse(output.count, `${path}.count`);
    if (output.privateThreadIds !== undefined && (!Array.isArray(output.privateThreadIds) || output.privateThreadIds.some((id) => typeof id !== 'string'))) {
      throw new SchemaValidationError(`${path}.privateThreadIds`, 'must be an array of strings.');
    }
    return {
      count,
      ...(Array.isArray(output.privateThreadIds) ? { privateThreadIds: output.privateThreadIds as string[] } : {}),
    };
  },
};
const agentCountOutput = objectSchema({ count: numberSchema({ integer: true, min: 0 }) });
const sendInput = objectSchema({
  body: stringSchema({ minLength: 1, maxLength: 20_000 }),
  credential: stringSchema({ minLength: 1, maxLength: 300 }),
});
const sendOutput = objectSchema({ delivered: booleanSchema(), receiptId: stringSchema({ minLength: 1, maxLength: 80 }) });
const reportOutput = objectSchema({ items: arraySchema(stringSchema({ maxLength: 30_000 }), { maxItems: 500 }) });
const scopedItemsOutput = objectSchema({
  items: arraySchema(objectSchema({
    id: stringSchema({ minLength: 1, maxLength: 80 }),
    labels: arraySchema(stringSchema({ minLength: 1, maxLength: 80 }), { maxItems: 20 }),
  }), { maxItems: 100 }),
});
const agentScopedItemsOutput = objectSchema({
  items: arraySchema(objectSchema({ id: stringSchema({ minLength: 1, maxLength: 80 }) }), { maxItems: 100 }),
});

export interface FakeCall {
  operationId: string;
  input: unknown;
  accountId: string;
  generation: string;
}

export class FakeConnectorDriver implements ConnectorDriver {
  readonly id = 'fake';
  readonly calls: FakeCall[] = [];
  sendDelayMs = 5;
  preflightDelayMs = 0;
  readDelayMs = 0;
  failAfterSend = false;
  failBeforeSend = false;
  searchResult: unknown = { count: 1, privateThreadIds: ['private-thread-1'] };
  reportResult: unknown = { items: ['report-item'] };
  scopedItemsResult: unknown = { items: [
    { id: 'approved-message', labels: ['label:approved'] },
    { id: 'private-message', labels: ['label:private'] },
  ] };

  readonly capabilities = [
    { id: 'fake.read', connectorId: this.id, requiredScopes: ['fake.read'] },
    { id: 'fake.write', connectorId: this.id, requiredScopes: ['fake.write'] },
  ] as const;

  readonly operations: readonly ConnectorOperation<any, any>[] = [
    {
      id: 'fake.search',
      connectorId: this.id,
      capabilityId: 'fake.read',
      kind: 'read',
      approval: 'none',
      title: 'Search fake provider',
      input: searchInput,
      output: countOutput,
      constraintKeys: ['querySuffix'],
      constrain(input, constraints) {
        const suffix = constraints.querySuffix;
        if (typeof suffix !== 'string' || !suffix.trim()) throw new ConnectorError('unsupported_constraint', 'querySuffix must be nonempty text.');
        return { ...input, query: `${input.query} ${suffix}` };
      },
      agentOutput: agentCountOutput,
      projectAgentOutput: (output: { count: number }) => ({ count: output.count }),
      run: async (input: { query: string }, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.search', input, accountId: context.connection.accountId, generation: context.connection.generation });
        if (this.readDelayMs) await new Promise((resolve) => setTimeout(resolve, this.readDelayMs));
        return this.searchResult;
      },
    },
    {
      id: 'fake.send',
      connectorId: this.id,
      capabilityId: 'fake.write',
      kind: 'write',
      approval: 'operator',
      title: 'Send fake message',
      input: sendInput,
      output: sendOutput,
      approvalPreview: (input: { body: string; credential: string }) => ({ action: 'send', body: input.body, credential: input.credential }),
      run: async (input: { body: string; credential: string }, context) => {
        if (this.preflightDelayMs) await new Promise((resolve) => setTimeout(resolve, this.preflightDelayMs));
        context.assertCurrentConnection();
        if (this.failBeforeSend) throw new ConnectorNoEffectError('provider_error');
        this.calls.push({ operationId: 'fake.send', input, accountId: context.connection.accountId, generation: context.connection.generation });
        await new Promise((resolve) => setTimeout(resolve, this.sendDelayMs));
        if (this.failAfterSend) throw new Error('Simulated response loss after the provider accepted the write.');
        return { delivered: true, receiptId: `receipt-${this.calls.length}` };
      },
    },
    {
      id: 'fake.send-constrained',
      connectorId: this.id,
      capabilityId: 'fake.write',
      kind: 'write',
      approval: 'operator',
      title: 'Send constrained fake message',
      input: sendInput,
      output: sendOutput,
      constraintKeys: ['bodySuffix'],
      constrain(input: { body: string; credential: string }, constraints) {
        const suffix = constraints.bodySuffix;
        if (typeof suffix !== 'string' || !suffix.trim()) throw new ConnectorError('unsupported_constraint', 'bodySuffix must be nonempty text.');
        return { ...input, body: `${input.body}${suffix}` };
      },
      approvalPreview: (input: { body: string }) => ({ action: 'send', body: input.body }),
      run: async (input: { body: string; credential: string }, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.send-constrained', input, accountId: context.connection.accountId, generation: context.connection.generation });
        await new Promise((resolve) => setTimeout(resolve, this.sendDelayMs));
        return { delivered: true, receiptId: `receipt-${this.calls.length}` };
      },
    },
    {
      id: 'fake.unbounded-input',
      connectorId: this.id,
      capabilityId: 'fake.read',
      kind: 'read',
      approval: 'none',
      title: 'Exercise gateway input bounds',
      input: objectSchema({ payload: stringSchema() }),
      output: agentCountOutput,
      agentOutput: agentCountOutput,
      projectAgentOutput: (output: { count: number }) => output,
      run: async (_input, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.unbounded-input', input: {}, accountId: context.connection.accountId, generation: context.connection.generation });
        return { count: 1 };
      },
    },
    {
      id: 'fake.large-input',
      connectorId: this.id,
      capabilityId: 'fake.read',
      kind: 'read',
      approval: 'none',
      title: 'Exercise explicit large input bounds',
      input: objectSchema({ payload: stringSchema() }),
      maxInputBytes: 1024 * 1024,
      output: agentCountOutput,
      agentOutput: agentCountOutput,
      projectAgentOutput: (output: { count: number }) => output,
      run: async (_input, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.large-input', input: {}, accountId: context.connection.accountId, generation: context.connection.generation });
        return { count: 1 };
      },
    },
    {
      id: 'fake.list-scoped',
      connectorId: this.id,
      capabilityId: 'fake.read',
      kind: 'read',
      approval: 'none',
      title: 'Read scoped fake messages',
      input: objectSchema({}),
      output: scopedItemsOutput,
      constraintKeys: ['allowedLabels'],
      constrain(input, constraints) {
        const labels = constraints.allowedLabels;
        if (!Array.isArray(labels) || labels.length === 0 || labels.some((label) => typeof label !== 'string' || !label.trim())) {
          throw new ConnectorError('unsupported_constraint', 'A nonempty allowed-label set is required.');
        }
        return input;
      },
      agentOutput: agentScopedItemsOutput,
      projectAgentOutput(output: { items: Array<{ id: string; labels: string[] }> }, context) {
        const labels = context.constraints.allowedLabels;
        if (!Array.isArray(labels) || labels.length === 0 || labels.some((label) => typeof label !== 'string')) {
          throw new ConnectorError('unsupported_constraint', 'A nonempty allowed-label set is required.');
        }
        const allowed = new Set(labels as string[]);
        return { items: output.items.filter((item) => item.labels.some((label) => allowed.has(label))).map((item) => ({ id: item.id })) };
      },
      run: async (_input, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.list-scoped', input: {}, accountId: context.connection.accountId, generation: context.connection.generation });
        return this.scopedItemsResult;
      },
    },
    {
      id: 'fake.report',
      connectorId: this.id,
      capabilityId: 'fake.read',
      kind: 'read',
      approval: 'none',
      title: 'Read fake report',
      input: objectSchema({}),
      output: reportOutput,
      agentOutput: reportOutput,
      projectAgentOutput: (output: { items: string[] }) => ({ items: output.items }),
      run: async (_input, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.report', input: {}, accountId: context.connection.accountId, generation: context.connection.generation });
        return this.reportResult;
      },
    },
    {
      id: 'fake.invalid-output',
      connectorId: this.id,
      capabilityId: 'fake.read',
      kind: 'read',
      approval: 'none',
      title: 'Exercise output validation',
      input: objectSchema({ value: stringSchema() }),
      output: countOutput,
      agentOutput: agentCountOutput,
      projectAgentOutput: (output: { count: number }) => ({ count: output.count }),
      run: async (_input, context) => {
        context.assertCurrentConnection();
        this.calls.push({ operationId: 'fake.invalid-output', input: null, accountId: context.connection.accountId, generation: context.connection.generation });
        return { count: 'not-a-number' };
      },
    },
  ];
}
