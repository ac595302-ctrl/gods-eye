import type { AgentCommand, AgentEngineId, AgentEvent, AgentFileChange, AgentQuestion, AgentUsage } from '../../../../shared/agentSessions';
import type { ResearchAttachmentContent, ResearchTool } from '../../../../shared/externalResearch';
import type { AgentAccess, AgentVerdict } from './agentPermissions';

/** One running engine for one chat. The host owns the chat; a driver only speaks the engine's own protocol. */
export interface AgentDriverContext {
  engine: AgentEngineId;
  /** The chat's private folder for this engine. Never inside a project. */
  directory: string;
  access: AgentAccess;
  /** The native chat to continue, when there is one. */
  threadId?: string;
  title: string;
  tools: readonly ResearchTool[];
  /** Full text given to the engine as its instructions. */
  instructions: string;
  hooks: AgentDriverHooks;
}
export type AgentAskVerdict = Extract<AgentVerdict, { answer: 'ask' }>;
export interface AgentDriverHooks {
  emit(events: AgentEvent[]): void;
  /** Asks the person. Resolves to false without an answer. One call is one decision for one request. */
  ask(request: AgentAskVerdict, files: readonly AgentFileChange[]): Promise<boolean>;
  /** A request that the rules refused, so that the chat can show why. */
  refused(what: string, why: string): void;
  question(questions: AgentQuestion[]): Promise<Record<string, string[]> | null>;
  callTool(name: string, input: unknown, signal: AbortSignal): Promise<unknown>;
  threadId(id: string): void;
  usage(usage: AgentUsage): void;
}
export interface AgentTurnInput { text: string; model: string; effort?: string; mode: 'default' | 'plan'; files: readonly ResearchAttachmentContent[]; /** An engine command ("init") instead of a message. */ command?: string; signal: AbortSignal }
export interface AgentDriver {
  /** Runs one message. Resolves when the engine ended the turn; `native` names it for going back. */
  send(input: AgentTurnInput, started: (native: string) => void): Promise<{ state: 'completed' | 'interrupted' }>;
  steer?(text: string): Promise<void>;
  interrupt(): Promise<void>;
  compact(selection: { model: string; effort?: string }): Promise<void>;
  /** Forgets this message and everything after it. Files are not touched. */
  rewind(native: string): Promise<void>;
  rename(title: string): Promise<void>;
  commands(): Promise<AgentCommand[]>;
  readonly closed: boolean;
  close(): Promise<void>;
}
export type AgentDriverFactory = (context: AgentDriverContext) => Promise<AgentDriver>;
/** `limitUntil`: a provider's limit is used up until this time (0: it does not say when), so the same try has no use before. */
export class AgentDriverError extends Error { constructor(message: string, readonly limitUntil?: number) { super(message); this.name = 'AgentDriverError'; } }
