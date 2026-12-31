import { z } from 'zod';

export const MAX_ROOM_MESSAGES_PER_TURN = 64;
export const MAX_ROOM_MESSAGE_CHARS = 2000;

export const agentRoomDeliveryModeSchema = z.enum(['direct-steer', 'parent-mediated', 'native-child-reply']);
export type AgentRoomDeliveryMode = z.infer<typeof agentRoomDeliveryModeSchema>;

export const agentRoomStatusSchema = z.enum(['queued', 'delivered', 'replied', 'rejected']);
export type AgentRoomStatus = z.infer<typeof agentRoomStatusSchema>;

export const agentRoomMessageSchema = z
  .object({
    id: z.string().trim().min(1).max(160),
    sender: z.union([z.literal('operator'), z.literal('orchestrator'), z.string().regex(/^A[1-9]\d?$/)]),
    recipient: z.union([z.literal('orchestrator'), z.literal('operator'), z.string().regex(/^A[1-9]\d?$/)]),
    mentions: z.array(z.string().regex(/^(?:orchestrator|A[1-9]\d?)$/i)).max(6).default([]),
    replyToId: z.string().trim().min(1).max(160).optional(),
    text: z.string().trim().min(1).max(MAX_ROOM_MESSAGE_CHARS),
    deliveryMode: agentRoomDeliveryModeSchema,
    status: agentRoomStatusSchema,
    createdAt: z.string().datetime(),
  })
  .strict();

export type AgentRoomMessage = z.infer<typeof agentRoomMessageSchema>;

export const agentRoomSendInputSchema = z
  .object({
    requestKey: z.string().trim().min(1).max(160),
    recipient: z.union([z.literal('orchestrator'), z.string().regex(/^A[1-9]\d?$/)]),
    text: z.string().trim().min(1).max(MAX_ROOM_MESSAGE_CHARS),
    replyToId: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export type AgentRoomSendInput = z.infer<typeof agentRoomSendInputSchema>;

/** Extracts @A1..@A12 and @orchestrator mentions without spawning new agents or adding grants. */
export function parseAgentRoomMentions(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(/@(orchestrator|A[1-9]\d?)\b/gi)) {
    const raw = match[1];
    const normalized = raw.toLowerCase() === 'orchestrator' ? 'orchestrator' : raw.toUpperCase();
    seen.add(normalized);
    if (seen.size >= 6) break;
  }
  return [...seen];
}

export function mergeAgentRoomMessage(
  items: readonly AgentRoomMessage[],
  incoming: AgentRoomMessage,
): AgentRoomMessage[] {
  const idx = items.findIndex((item) => item.id === incoming.id);
  if (idx >= 0) {
    return items.map((item, i) => (i === idx ? incoming : item));
  }
  if (items.length >= MAX_ROOM_MESSAGES_PER_TURN) {
    throw new Error(`Agent coordination room budget exceeded (${MAX_ROOM_MESSAGES_PER_TURN} messages per turn).`);
  }
  return [...items, incoming];
}

export interface ActiveCoordinationSteerer {
  steer(input: {
    recipient: string;
    text: string;
    mentions: string[];
    replyToId?: string;
  }): Promise<
    | { ok: true; deliveryMode: 'direct-steer' | 'parent-mediated' }
    | { ok: false; error: string }
  >;
}

interface ActiveRunLease {
  conversationId: string;
  requestKey: string;
  admittedAgentIds: Set<string>;
  messages: AgentRoomMessage[];
  steerer: ActiveCoordinationSteerer;
  emit: (message: AgentRoomMessage) => void;
  closed: boolean;
}

/** In-memory active-run lease registry binding conversationId + requestKey + admitted child IDs.
 * Cancel, completion, or server restart closes the lease immediately so sends to dead agents fail closed. */
export class AgentCoordinationRoomRegistry {
  private readonly leases = new Map<string, ActiveRunLease>();

  openLease(input: {
    conversationId: string;
    requestKey: string;
    steerer: ActiveCoordinationSteerer;
    emit: (message: AgentRoomMessage) => void;
  }) {
    const existing = this.leases.get(input.conversationId);
    if (existing) existing.closed = true;
    const lease: ActiveRunLease = {
      conversationId: input.conversationId,
      requestKey: input.requestKey,
      admittedAgentIds: new Set(['orchestrator']),
      messages: [],
      steerer: input.steerer,
      emit: input.emit,
      closed: false,
    };
    this.leases.set(input.conversationId, lease);
    const thisRef = this;
    return {
      admitAgent(publicAgentId: string) {
        if (!lease.closed && /^A[1-9]\d?$/.test(publicAgentId)) {
          lease.admittedAgentIds.add(publicAgentId);
        }
      },
      recordNativeReply(inputReply: {
        id: string;
        agentId: string;
        text: string;
        replyToId?: string;
        createdAt?: string;
      }) {
        if (lease.closed || !lease.admittedAgentIds.has(inputReply.agentId)) return;
        const clean = inputReply.text.trim().slice(0, MAX_ROOM_MESSAGE_CHARS);
        if (!clean) return;
        const msg: AgentRoomMessage = {
          id: inputReply.id,
          sender: inputReply.agentId,
          recipient: 'operator',
          mentions: parseAgentRoomMentions(clean),
          ...(inputReply.replyToId ? { replyToId: inputReply.replyToId } : {}),
          text: clean,
          deliveryMode: 'native-child-reply',
          status: 'replied',
          createdAt: inputReply.createdAt || new Date().toISOString(),
        };
        if (lease.messages.length >= MAX_ROOM_MESSAGES_PER_TURN && !lease.messages.some((m) => m.id === msg.id)) {
          return;
        }
        lease.messages = mergeAgentRoomMessage(lease.messages, msg);
        lease.emit(msg);
      },
      snapshot(): AgentRoomMessage[] {
        return [...lease.messages];
      },
      close() {
        lease.closed = true;
        if (thisRef.leases.get(input.conversationId) === lease) {
          thisRef.leases.delete(input.conversationId);
        }
      },
    };
  }

  hasActiveLease(conversationId: string, requestKey?: string): boolean {
    const lease = this.leases.get(conversationId);
    if (!lease || lease.closed) return false;
    return requestKey === undefined || lease.requestKey === requestKey;
  }

  async sendMessage(
    conversationId: string,
    rawInput: unknown,
    messageId: string,
    nowIso = new Date().toISOString(),
  ): Promise<
    | { ok: true; message: AgentRoomMessage }
    | { ok: false; status: number; error: string }
  > {
    const parsed = agentRoomSendInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, status: 400, error: parsed.error.issues[0]?.message || 'Invalid room message.' };
    }
    const input = parsed.data;
    const lease = this.leases.get(conversationId);
    if (!lease || lease.closed) {
      return {
        ok: false,
        status: 409,
        error: 'No active coordination run is open for this conversation. Completed or cancelled agents cannot receive live messages.',
      };
    }
    if (lease.requestKey !== input.requestKey) {
      return {
        ok: false,
        status: 409,
        error: 'This coordination message targets an inactive or superseded turn.',
      };
    }
    if (!lease.admittedAgentIds.has(input.recipient)) {
      return {
        ok: false,
        status: 404,
        error: `Recipient ${input.recipient} is not an admitted active agent in this turn. Mentioning an agent never spawns one.`,
      };
    }
    if (input.replyToId && !lease.messages.some((m) => m.id === input.replyToId)) {
      return { ok: false, status: 404, error: 'The referenced message to reply to does not belong to this turn.' };
    }
    if (lease.messages.length >= MAX_ROOM_MESSAGES_PER_TURN) {
      return {
        ok: false,
        status: 429,
        error: `Coordination room message limit (${MAX_ROOM_MESSAGES_PER_TURN}) reached for this turn.`,
      };
    }

    const mentions = parseAgentRoomMentions(input.text);
    const unverifiedMention = mentions.find((m) => !lease.admittedAgentIds.has(m));
    if (unverifiedMention) {
      return {
        ok: false,
        status: 422,
        error: `@${unverifiedMention} is not an active admitted agent in this turn. Mentioning an agent cannot spawn one or expand permissions.`,
      };
    }

    const steered = await lease.steerer.steer({
      recipient: input.recipient,
      text: input.text,
      mentions,
      replyToId: input.replyToId,
    });

    if (lease.closed) {
      return { ok: false, status: 409, error: 'The turn ended before the runtime acknowledged delivery.' };
    }
    if (steered.ok === false) {
      return {
        ok: false,
        status: 409,
        error: (steered as { ok: false; error: string }).error,
      };
    }

    const delivered: AgentRoomMessage = {
      id: messageId,
      sender: 'operator',
      recipient: input.recipient,
      mentions,
      ...(input.replyToId ? { replyToId: input.replyToId } : {}),
      text: input.text,
      deliveryMode: steered.deliveryMode,
      status: 'delivered',
      createdAt: nowIso,
    };
    lease.messages = mergeAgentRoomMessage(lease.messages, delivered);
    lease.emit(delivered);
    return { ok: true, message: delivered };
  }
}

export const globalAgentCoordinationRoom = new AgentCoordinationRoomRegistry();
