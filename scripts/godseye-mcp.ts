#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { isIP } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const DEFAULT_ORIGIN = 'http://127.0.0.1:3000';
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_ERROR_RESPONSE_BYTES = 32 * 1024;
const MAX_JSON_DEPTH = 20;
const MAX_JSON_NODES = 10_000;
const AGENT_KEY_PATTERN = /^gek_v1\.[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/;
const OPERATION_ID_PATTERN = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_.-]*$/;
const APPROVAL_ID_PATTERN = /^approval_[a-f0-9-]{36}$/;
const APPROVAL_STATUSES = new Set([
  'pending', 'executing', 'approved', 'denied', 'expired', 'stale',
  'failed_before_send', 'unknown_external_outcome',
]);
const INVOKE_STATUSES = new Set(['completed', 'pending_approval', 'approval_replay']);
const CONNECTOR_ERROR_MESSAGES: Record<string, string> = {
  invalid_input: 'The connector gateway rejected the input.',
  invalid_output: 'The connector gateway rejected an invalid connector response.',
  scope_missing: 'The connected account is missing a required provider scope.',
  not_connected: 'The requested provider is not connected.',
  connection_changed: 'The provider connection changed during the request.',
  capability_disabled: 'The requested capability is disabled by the operator.',
  not_granted: 'This server-side agent key has no grant for the requested capability.',
  permission_changed: 'The agent grant changed during the request.',
  unsupported_constraint: 'The agent grant does not contain a selector required for this operation.',
  missing_request_key: 'A stable requestKey is required for approval-backed operations.',
  idempotency_conflict: 'This requestKey was already used for a different operation or input.',
  rate_limited: 'The connector gateway rate-limited this operation.',
  not_authorized: 'The agent key is invalid, revoked, or not authorized for this request.',
  unsupported_projection: 'This operation has no approved agent-output projection.',
  approval_stale: 'The approval is stale and cannot be used.',
  not_found: 'The approval was not found or is not visible to this agent.',
  provider_error: 'The connector provider request failed.',
};

export class BridgeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: { httpStatus?: number; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'BridgeError';
  }
}

export interface BridgeConfiguration {
  origin: string;
  agentKey: string;
  timeoutMs: number;
}

export function validateConnectorOrigin(value: string): URL {
  if (typeof value !== 'string' || !value || value !== value.trim() || /[\u0000-\u0020\u007f]/.test(value)) {
    throw new BridgeError('invalid_configuration', 'GODS_EYE_CONNECTOR_ORIGIN must be an HTTPS origin, or an HTTP loopback origin for local use.');
  }

  let url: URL;
  try { url = new URL(value); }
  catch { throw new BridgeError('invalid_configuration', 'GODS_EYE_CONNECTOR_ORIGIN is not a valid origin.'); }

  const rawAuthority = value.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1] || '';
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const loopback = host === 'localhost'
    || (isIP(host) === 4 && host.split('.')[0] === '127')
    || host === '::1';

  if (!['https:', 'http:'].includes(url.protocol)
    || rawAuthority.includes('@')
    || url.username || url.password
    || !host
    || url.pathname !== '/' || url.search || url.hash
    || (url.protocol === 'http:' && !loopback)) {
    throw new BridgeError('invalid_configuration', 'GODS_EYE_CONNECTOR_ORIGIN must be a bare HTTPS origin; HTTP is allowed only for loopback development.');
  }

  return new URL(url.origin);
}

function validateAgentKey(agentKey: string): string {
  if (typeof agentKey !== 'string' || !AGENT_KEY_PATTERN.test(agentKey)) {
    throw new BridgeError('invalid_configuration', 'GODS_EYE_AGENT_KEY must be a valid, unmodified connector agent key.');
  }
  return agentKey;
}

function validateTimeout(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_TIMEOUT_MS;
  if (!/^\d{1,5}$/.test(value)) {
    throw new BridgeError('invalid_configuration', `GODS_EYE_MCP_TIMEOUT_MS must be between 100 and ${MAX_TIMEOUT_MS}.`);
  }
  const timeoutMs = Number(value);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new BridgeError('invalid_configuration', `GODS_EYE_MCP_TIMEOUT_MS must be between 100 and ${MAX_TIMEOUT_MS}.`);
  }
  return timeoutMs;
}

export function loadBridgeConfiguration(env: Readonly<Record<string, string | undefined>>): BridgeConfiguration {
  const origin = validateConnectorOrigin(env.GODS_EYE_CONNECTOR_ORIGIN ?? DEFAULT_ORIGIN).origin;
  const agentKey = validateAgentKey(env.GODS_EYE_AGENT_KEY ?? '');
  return { origin, agentKey, timeoutMs: validateTimeout(env.GODS_EYE_MCP_TIMEOUT_MS) };
}

type JsonRecord = Record<string, unknown>;
type FetchLike = typeof fetch;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizedKey(value: string): string {
  return value.replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function isCredentialField(key: string): boolean {
  const normalized = normalizedKey(key);
  // Page/pagination tokens are opaque provider cursors, not credentials. Treat
  // credential names explicitly so read-only pagination remains usable while
  // secrets never cross the agent bridge as input or projected output.
  return (normalized.includes('token') && !/^(?:next)?(?:page|pagination)token$/.test(normalized))
    || normalized.includes('secret') || normalized.includes('credential')
    || normalized.includes('password') || normalized.includes('authorization') || normalized.includes('cookie')
    || normalized === 'apikey' || normalized === 'accesskey' || normalized === 'privatekey';
}

function assertJsonBounds(
  value: unknown,
  limits: { maxBytes: number; maxDepth: number; maxNodes: number; rejectCredentialFields?: boolean },
): string {
  let nodes = 0;
  const visited = new WeakSet<object>();
  const visit = (item: unknown, depth: number): void => {
    if (depth > limits.maxDepth) throw new BridgeError('bounds_exceeded', 'Connector data exceeds the maximum JSON nesting depth.');
    nodes += 1;
    if (nodes > limits.maxNodes) throw new BridgeError('bounds_exceeded', 'Connector data contains too many JSON values.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (Array.isArray(item)) {
      if (visited.has(item)) throw new BridgeError('invalid_input', 'Connector data must be acyclic JSON.');
      visited.add(item);
      for (const child of item) visit(child, depth + 1);
      return;
    }
    if (!isRecord(item) || (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)) {
      throw new BridgeError('invalid_input', 'Connector data must contain only JSON values.');
    }
    if (visited.has(item)) throw new BridgeError('invalid_input', 'Connector data must be acyclic JSON.');
    visited.add(item);
    for (const [key, child] of Object.entries(item)) {
      if (key.length > 128 || key === '__proto__' || key === 'prototype' || key === 'constructor') {
        throw new BridgeError('invalid_input', 'Connector data contains an invalid field name.');
      }
      if (limits.rejectCredentialFields && isCredentialField(key)) {
        throw new BridgeError('unsafe_input', 'Provider credentials are not accepted in connector input fields.');
      }
      visit(child, depth + 1);
    }
  };

  visit(value, 0);
  let serialized: string;
  try { serialized = JSON.stringify(value); }
  catch { throw new BridgeError('invalid_input', 'Connector data must be JSON serializable.'); }
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > limits.maxBytes) {
    throw new BridgeError('bounds_exceeded', 'Connector data exceeds the maximum request or response size.');
  }
  return serialized;
}

function redactString(value: string, agentKey: string): string {
  let redacted = value.split(agentKey).join('[REDACTED]');
  redacted = redacted
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bya29\.[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, '[REDACTED]');
  return redacted;
}

function sanitizeResponse(value: unknown, agentKey: string): unknown {
  let nodes = 0;
  const visit = (item: unknown, depth: number): unknown => {
    nodes += 1;
    if (depth > MAX_JSON_DEPTH || nodes > MAX_JSON_NODES) {
      throw new BridgeError('invalid_response', 'Connector response exceeded a safe structural bound.');
    }
    if (typeof item === 'string') return redactString(item, agentKey);
    if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) return item;
    if (Array.isArray(item)) return item.map((child) => visit(child, depth + 1));
    if (!isRecord(item)) throw new BridgeError('invalid_response', 'Connector gateway returned a non-JSON response.');

    const safe: JsonRecord = {};
    for (const [key, child] of Object.entries(item)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
      safe[key] = isCredentialField(key) ? '[REDACTED]' : visit(child, depth + 1);
    }
    return safe;
  };
  return visit(value, 0);
}

function isJsonContentType(value: string | null): boolean {
  return value !== null && /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|\s*$)/i.test(value);
}

async function cancelBody(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* The peer may already have closed the stream. */ }
}

async function readBoundedJson(response: Response, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  if (!isJsonContentType(response.headers.get('content-type'))) {
    await cancelBody(response);
    throw new BridgeError('invalid_response', 'Connector gateway returned a non-JSON response.');
  }

  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) {
      await cancelBody(response);
      throw new BridgeError('invalid_response', 'Connector gateway returned an invalid response length.');
    }
    if (Number(declaredLength) > maxBytes) {
      await cancelBody(response);
      throw new BridgeError('bounds_exceeded', 'Connector gateway response exceeds the configured size bound.');
    }
  }

  if (!response.body) throw new BridgeError('invalid_response', 'Connector gateway returned an empty response.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new BridgeError('bounds_exceeded', 'Connector gateway response exceeds the configured size bound.');
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch { /* The stream may have been cancelled. */ }
  }

  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); }
  catch { throw new BridgeError('invalid_response', 'Connector gateway returned invalid UTF-8.'); }
  try { return JSON.parse(text) as unknown; }
  catch { throw new BridgeError('invalid_response', 'Connector gateway returned malformed JSON.'); }
}

function connectorHttpError(status: number, body: unknown, retryAfterHeader: string | null): BridgeError {
  const rawCode = isRecord(body) && typeof body.code === 'string' ? body.code : '';
  const code = Object.hasOwn(CONNECTOR_ERROR_MESSAGES, rawCode) ? rawCode
    : status === 429 ? 'rate_limited'
      : status === 401 || status === 403 ? 'not_authorized'
        : status === 404 ? 'not_found' : 'http_error';
  const retryFromBody = isRecord(body) && isRecord(body.detail) ? body.detail.retryAfterMs : undefined;
  const retryFromHeader = retryAfterHeader && /^\d{1,5}$/.test(retryAfterHeader)
    ? Number(retryAfterHeader) * 1000 : undefined;
  const retryAfterMs = typeof retryFromBody === 'number' && Number.isSafeInteger(retryFromBody)
    && retryFromBody >= 0 && retryFromBody <= 3_600_000
    ? retryFromBody
    : retryFromHeader !== undefined && retryFromHeader <= 3_600_000 ? retryFromHeader : undefined;
  const details = {
    httpStatus: status,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
  return new BridgeError(code, CONNECTOR_ERROR_MESSAGES[code] || `Connector gateway returned HTTP ${status}.`, details);
}

function cancellationError(signal: AbortSignal | undefined, timedOut: boolean): BridgeError {
  return signal?.aborted
    ? new BridgeError('cancelled', 'The MCP request was cancelled. If a write proposal response was lost, retry only with the same requestKey.')
    : timedOut
      ? new BridgeError('timeout', 'The connector gateway timed out. A write proposal may still have been created; retry only with the same requestKey.')
      : new BridgeError('transport_error', 'The connector gateway request failed. If a write proposal response was lost, retry only with the same requestKey.');
}

export class ConnectorGatewayClient {
  private readonly origin: URL;
  private readonly agentKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(config: BridgeConfiguration, fetchImpl: FetchLike = fetch) {
    this.origin = validateConnectorOrigin(config.origin);
    this.agentKey = validateAgentKey(config.agentKey);
    this.timeoutMs = config.timeoutMs;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > MAX_TIMEOUT_MS) {
      throw new BridgeError('invalid_configuration', `Connector timeout must be between 100 and ${MAX_TIMEOUT_MS} milliseconds.`);
    }
    this.fetchImpl = fetchImpl;
  }

  async invoke(operationId: string, input: JsonRecord, requestKey: string, signal?: AbortSignal): Promise<JsonRecord> {
    if (!OPERATION_ID_PATTERN.test(operationId) || operationId.length > 100) {
      throw new BridgeError('invalid_input', 'operationId is not a valid connector operation identifier.');
    }
    if (typeof requestKey !== 'string' || !requestKey.trim() || requestKey !== requestKey.trim()
      || requestKey.length > 200 || /[\u0000-\u001f\u007f]/.test(requestKey)) {
      throw new BridgeError('invalid_input', 'requestKey must be a stable, non-empty string of at most 200 characters.');
    }
    if (!isRecord(input)) throw new BridgeError('invalid_input', 'Connector input must be a JSON object.');
    const requestBody = assertJsonBounds({ operationId, input, requestKey }, {
      maxBytes: MAX_REQUEST_BYTES,
      maxDepth: 12,
      maxNodes: 2_000,
      rejectCredentialFields: true,
    });
    const value = await this.requestJson('/api/connectors/invoke', 'POST', requestBody, signal);
    if (!isRecord(value) || !INVOKE_STATUSES.has(String(value.status)) || value.operationId !== operationId) {
      throw new BridgeError('invalid_response', 'Connector gateway returned an unexpected invoke result.');
    }
    if ((value.status === 'pending_approval' || value.status === 'approval_replay')
      && (typeof value.approvalId !== 'string' || !APPROVAL_ID_PATTERN.test(value.approvalId))) {
      throw new BridgeError('invalid_response', 'Connector gateway returned an invalid approval reference.');
    }
    if (value.status === 'approval_replay' && !APPROVAL_STATUSES.has(String(value.approvalStatus))) {
      throw new BridgeError('invalid_response', 'Connector gateway returned an invalid replay status.');
    }
    if (value.status === 'completed' && !Object.hasOwn(value, 'result')) {
      throw new BridgeError('invalid_response', 'Connector gateway returned a completed result without an output value.');
    }

    const sanitized = sanitizeResponse(value, this.agentKey);
    if (!isRecord(sanitized)) throw new BridgeError('invalid_response', 'Connector gateway returned an invalid result.');
    if (value.status === 'pending_approval') {
      sanitized.message = 'Awaiting operator approval. This is not a completed or sent action; poll get_connector_approval_status for updates.';
    } else if (value.status === 'approval_replay') {
      sanitized.message = 'This request reused an existing approval. Check approvalStatus; this response does not itself claim a new provider action.';
    } else {
      sanitized.message = 'The connector gateway reports that the operation completed.';
    }
    assertJsonBounds(sanitized, { maxBytes: MAX_RESPONSE_BYTES, maxDepth: MAX_JSON_DEPTH, maxNodes: MAX_JSON_NODES });
    return sanitized;
  }

  async approvalStatus(approvalId: string, signal?: AbortSignal): Promise<JsonRecord> {
    if (typeof approvalId !== 'string' || !APPROVAL_ID_PATTERN.test(approvalId)) {
      throw new BridgeError('invalid_input', 'approvalId is not a valid connector approval identifier.');
    }
    const value = await this.requestJson(`/api/connectors/approvals/${encodeURIComponent(approvalId)}/status`, 'GET', undefined, signal);
    if (!isRecord(value) || value.approvalId !== approvalId || !APPROVAL_STATUSES.has(String(value.status))
      || typeof value.edited !== 'boolean') {
      throw new BridgeError('invalid_response', 'Connector gateway returned an invalid approval status.');
    }
    const sanitized = sanitizeResponse(value, this.agentKey);
    if (!isRecord(sanitized)) throw new BridgeError('invalid_response', 'Connector gateway returned an invalid approval status.');
    const status = String(value.status);
    sanitized.message = status === 'pending'
      ? 'Operator approval is still pending; no provider completion is claimed.'
      : status === 'executing'
        ? 'The approved operation is executing; its external outcome is not yet final.'
        : status === 'approved'
          ? 'The gateway reports an approved terminal result.'
          : `The gateway reports the terminal approval status: ${status}.`;
    assertJsonBounds(sanitized, { maxBytes: MAX_RESPONSE_BYTES, maxDepth: MAX_JSON_DEPTH, maxNodes: MAX_JSON_NODES });
    return sanitized;
  }

  private async requestJson(pathname: string, method: 'GET' | 'POST', body: string | undefined, callerSignal?: AbortSignal): Promise<unknown> {
    if (callerSignal?.aborted) throw cancellationError(callerSignal, false);

    const controller = new AbortController();
    let timedOut = false;
    const abortFromCaller = () => controller.abort();
    callerSignal?.addEventListener('abort', abortFromCaller, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    try {
      const url = new URL(pathname, this.origin);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: {
            accept: 'application/json',
            authorization: `Bearer ${this.agentKey}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body }),
          cache: 'no-store',
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) throw cancellationError(callerSignal, timedOut);
        throw cancellationError(callerSignal, false);
      }

      if (response.status >= 300 && response.status < 400) {
        await cancelBody(response);
        throw new BridgeError('redirect_rejected', 'Connector gateway redirects are not followed. Check the configured origin.');
      }
      if (!response.ok) {
        let errorBody: unknown;
        try { errorBody = await readBoundedJson(response, MAX_ERROR_RESPONSE_BYTES, controller.signal); }
        catch (error) {
          if (controller.signal.aborted) throw cancellationError(callerSignal, timedOut);
          if (!(error instanceof BridgeError)) throw error;
        }
        throw connectorHttpError(response.status, errorBody, response.headers.get('retry-after'));
      }

      try { return await readBoundedJson(response, MAX_RESPONSE_BYTES, controller.signal); }
      catch (error) {
        if (controller.signal.aborted) throw cancellationError(callerSignal, timedOut);
        throw error;
      }
    } catch (error) {
      if (error instanceof BridgeError) throw error;
      if (controller.signal.aborted) throw cancellationError(callerSignal, timedOut);
      throw new BridgeError('invalid_response', 'Connector gateway response could not be processed safely.');
    } finally {
      clearTimeout(timeout);
      callerSignal?.removeEventListener('abort', abortFromCaller);
    }
  }
}

function toolText(value: unknown, isError = false) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}

function safeToolError(error: unknown) {
  if (error instanceof BridgeError) {
    return {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details.httpStatus === undefined ? {} : { httpStatus: error.details.httpStatus }),
        ...(error.details.retryAfterMs === undefined ? {} : { retryAfterMs: error.details.retryAfterMs }),
      },
    };
  }
  return { error: { code: 'bridge_error', message: 'The connector bridge could not complete the request.' } };
}

export function createBridgeServer(gateway: ConnectorGatewayClient): McpServer {
  const server = new McpServer(
    { name: 'gods-eye-external-apps-bridge', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false } } },
  );

  server.registerTool('invoke_connector', {
    title: 'Invoke a granted connector operation',
    description: 'Advanced connector invocation for an operation not covered by the named Gmail, X and God’s Eye tools. Use a named tool when available. The configured gateway uses a scoped agent key that is never accepted as an argument. Writes only create approval proposals; pending_approval is not sent or completed. Supply a stable requestKey and reuse it unchanged after a timeout or lost response. The gateway remains authoritative for schemas, grants, capability switches, and safe output projection.',
    inputSchema: z.object({
      operationId: z.string().min(3).max(100).regex(OPERATION_ID_PATTERN),
      input: z.record(z.string(), z.unknown()),
      requestKey: z.string().min(1).max(200).refine((value) => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value)),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ operationId, input, requestKey }, { signal }) => {
    try { return toolText(await gateway.invoke(operationId, input, requestKey, signal)); }
    catch (error) { return toolText(safeToolError(error), true); }
  });

  // Stable, discoverable names for the operations mounted in the current
  // gateway. These are thin aliases, not an alternate permission authority:
  // the server still validates inputs, scoped grants, switches, projections,
  // rate limits, and operator approval on every invocation.
  const namedOperations = [
    { name: 'gmail_list_labels', operationId: 'gmail.labels.list', title: 'List Gmail labels', write: false },
    { name: 'gmail_search', operationId: 'gmail.search', title: 'Search Gmail messages', write: false },
    { name: 'gmail_get_message', operationId: 'gmail.message.get', title: 'Read a Gmail message', write: false },
    { name: 'gmail_get_thread', operationId: 'gmail.thread.get', title: 'Read a Gmail thread', write: false },
    { name: 'gmail_send', operationId: 'gmail.send', title: 'Propose a Gmail send for operator approval', write: true },
    { name: 'gmail_draft', operationId: 'gmail.draft', title: 'Propose a Gmail draft change for operator approval', write: true },
    { name: 'x_timeline', operationId: 'x.timeline', title: 'Read X home timeline', write: false },
    { name: 'x_mentions', operationId: 'x.mentions', title: 'Read X mentions', write: false },
    { name: 'x_search', operationId: 'x.search', title: 'Search recent X posts', write: false },
    { name: 'x_get_post', operationId: 'x.post', title: 'Read a single X post', write: false },
    { name: 'x_following', operationId: 'x.following', title: 'Read X following list', write: false },
    // God's Eye's own features (news program pass 4): Memory reads, ranked alerts and decisions on them, report drafts,
    // map picture requests, price candles and citation checks, under the same grants, approvals and audit.
    { name: 'godseye_memory_search', operationId: 'godseye.memory.search', title: 'Search Unified Memory records (input: query, optional type any/article/report/map_capture/note/market, limit up to 20)', write: false },
    { name: 'godseye_memory_record', operationId: 'godseye.memory.record', title: 'Read one Unified Memory record (objectId and optional expectedRevision from search, null if changed or unavailable)', write: false },
    { name: 'godseye_alert_matches', operationId: 'godseye.alerts.matches', title: 'Read recent ranked alerts: tier, score, reasons, alertId, state and the latest decisions (input: optional limit up to 50)', write: false },
    { name: 'godseye_alert_propose', operationId: 'godseye.alerts.propose', title: 'Propose an alert rule for operator approval (input: name, keywords and/or topics, optional publishers, match, instructions)', write: true },
    { name: 'godseye_alert_decide', operationId: 'godseye.alerts.decide', title: 'Propose decisions on alerts for operator approval (input: decisions, up to 20 of alertId, action handled/dismissed/snoozed/reopened/important/not-important, until for a snooze, note)', write: true },
    { name: 'godseye_report_draft', operationId: 'godseye.reports.draft', title: 'Propose a Report Studio draft for operator approval (input: title, body up to 60000 characters, optional question, sourceIds of records you read)', write: true },
    { name: 'godseye_map_picture_request', operationId: 'godseye.maps.request', title: 'Ask for a World Map picture of a place, for operator approval (input: lat, lng, label, optional rangeKm and reason)', write: true },
    { name: 'godseye_map_picture_requests', operationId: 'godseye.maps.requests', title: 'Read the state of your World Map picture requests, with the picture record ID once taken (input: optional limit up to 50)', write: false },
    { name: 'godseye_market_candles', operationId: 'godseye.market.candles', title: 'Read price candles from Stock Desk (input: symbol, optional range 5m/1M/6M/52W/5Y)', write: false },
    { name: 'godseye_citation_check', operationId: 'godseye.citations.check', title: 'Check citations: whether each link answers and whether each quote is in a source an agent may read; verdicts only (input: citations, up to 20 of url and up to 3 quotes, optional links)', write: false },
    { name: 'godseye_message_places', operationId: 'godseye.messages.places', title: 'List the channels and chats the operator’s own bots may write in (input: optional limit up to 50)', write: false },
    { name: 'godseye_message_send', operationId: 'godseye.messages.send', title: 'Propose a message in Discord, Telegram or Slack for operator approval (input: app, placeId from godseye_message_places, text)', write: true },
  ] as const;
  for (const operation of namedOperations) {
    server.registerTool(operation.name, {
      title: operation.title,
      description: `${operation.title} through the God’s Eye connector gateway. Supply operation input as a JSON object and a stable requestKey. ${operation.write
        ? 'This only proposes a write; pending_approval is not a completed provider action. Reuse the requestKey after a lost response and check get_connector_approval_status.'
        : 'The gateway applies the current connection, operator switch, scoped agent grant, and safe output projection.'}`,
      inputSchema: z.object({
        input: z.record(z.string(), z.unknown()),
        requestKey: z.string().min(1).max(200).refine((value) => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value)),
      }).strict(),
      annotations: { readOnlyHint: !operation.write, destructiveHint: operation.write, idempotentHint: true, openWorldHint: true },
    }, async ({ input, requestKey }, { signal }) => {
      try { return toolText(await gateway.invoke(operation.operationId, input, requestKey, signal)); }
      catch (error) { return toolText(safeToolError(error), true); }
    });
  }

  server.registerTool('get_connector_approval_status', {
    title: 'Check connector approval status',
    description: 'Read the current status of an approval created by this agent key. This is a single bounded poll and returns immediately; it never waits for an operator or decides an approval. Pending and executing are explicitly nonterminal.',
    inputSchema: z.object({ approvalId: z.string().regex(APPROVAL_ID_PATTERN) }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ approvalId }, { signal }) => {
    try { return toolText(await gateway.approvalStatus(approvalId, signal)); }
    catch (error) { return toolText(safeToolError(error), true); }
  });

  return server;
}

async function main(): Promise<void> {
  const config = loadBridgeConfiguration(process.env);
  const server = createBridgeServer(new ConnectorGatewayClient(config));
  const transport = new StdioServerTransport();
  transport.onerror = () => process.stderr.write('[godseye-mcp] MCP stdio transport error.\n');
  process.once('SIGINT', () => { void server.close(); });
  process.once('SIGTERM', () => { void server.close(); });
  await server.connect(transport);
}

export function runBridge(): Promise<void> {
  return main().catch((error: unknown) => {
    process.stderr.write(`[godseye-mcp] ${error instanceof BridgeError ? error.message : 'Startup failed.'}\n`);
    process.exitCode = 1;
  });
}

// Started directly (npm run external-apps:mcp). The built file has its own entry (agentBridge.entry.ts).
const entrypoint = process.argv[1] ? path.resolve(process.argv[1]) : '', self = import.meta.url;
if (self && entrypoint === fileURLToPath(self)) void runBridge();
