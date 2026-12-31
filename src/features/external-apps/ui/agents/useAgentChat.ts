import { useCallback, useEffect, useRef, useState } from 'react';
import { RESEARCH_TEXT_CADENCE_MS } from '../../../ask-ai/ui/research/researchTextBuffer';
import { applyAgentEvents, emptyTranscript, type AgentEngineId, type AgentEvent, type AgentItem, type AgentSessionSummary, type AgentTranscript } from '../../../../shared/agentSessions';
import type { AgentClient, AgentReply, AgentStreamState } from './agentClient';

export const words = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

/** One conversation: its items, its live stream and the answers to its requests. The chat and the side chat use it.
 * Nothing runs while `active` is false: the stream is closed, and opening it again reads what was missed. */
export function useAgentChat({ client, engine, id, active, onSession, onList, onError }: { client: AgentClient; engine: AgentEngineId; id: string | null; active: boolean; onSession?(session: AgentSessionSummary): void; onList?(events: AgentEvent[]): void; onError(text: string): void }) {
  const [transcript, setTranscript] = useState<AgentTranscript>(emptyTranscript);
  const [opening, setOpening] = useState(false);
  const [stream, setStream] = useState<AgentStreamState>('connecting');
  const [attempt, setAttempt] = useState(0);
  const queue = useRef<AgentEvent[]>([]), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ready = useRef<(() => void) | undefined>(undefined), fresh = useRef<string | null>(null), shown = useRef<string | null>(null);
  const latest = useRef({ onSession, onList, onError }); latest.current = { onSession, onList, onError };

  // Events arrive in bursts; one draw per cadence, so only the live row changes.
  const enqueue = useCallback((events: AgentEvent[]) => {
    const rows = events.filter(event => event.type === 'sessions'); if (rows.length) latest.current.onList?.(rows);
    queue.current.push(...events.filter(event => event.type !== 'sessions'));
    timer.current ??= setTimeout(() => { timer.current = undefined; const batch = queue.current; queue.current = []; if (batch.length) setTranscript(current => applyAgentEvents(current, batch)); }, RESEARCH_TEXT_CADENCE_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (shown.current !== id) { shown.current = id; queue.current = []; setTranscript(emptyTranscript()); setStream('connecting'); }
    if (!active || !id) { setOpening(false); return; }
    const owner = new AbortController(); let stop: (() => void) | undefined, lost = false;
    const load = async () => {
      const page = await client.open(engine, id, owner.signal);
      if (owner.signal.aborted) return;
      queue.current = [];
      setTranscript(current => ({ ...applyAgentEvents(emptyTranscript(), page.items.map(item => ({ type: 'item' as const, item }))), run: current.run, ...(page.session?.usage ? { usage: page.session.usage } : {}) }));
      if (page.session) latest.current.onSession?.(page.session);
    };
    const follow = () => {
      if (owner.signal.aborted) return;
      stop = client.subscribe(engine, id, enqueue, state => {
        if (owner.signal.aborted) return;
        setStream(state);
        if (state === 'offline') lost = true;
        if (state === 'open') { if (lost) { lost = false; void load().catch(() => undefined); } const waiting = ready.current; ready.current = undefined; waiting?.(); }
      });
    };
    // A chat that was made a moment ago is empty; its stream opens before its first message goes out.
    if (fresh.current === id) { fresh.current = null; follow(); }
    else { setOpening(true); load().catch(error => { if (!owner.signal.aborted) latest.current.onError(words(error, 'This chat could not be opened.')); }).finally(() => { if (!owner.signal.aborted) { setOpening(false); follow(); } }); }
    return () => { owner.abort(); stop?.(); };
  }, [client, engine, id, active, attempt, enqueue]);

  /** Call before the new id is selected; resolves when its stream is open (or after a short wait). */
  const begin = useCallback((next: string) => { fresh.current = next; return new Promise<void>(resolve => { const late = setTimeout(resolve, 3000); ready.current = () => { clearTimeout(late); resolve(); }; }); }, []);
  const reply = useCallback(async (item: AgentItem, answer: AgentReply) => {
    if (!id || item.kind !== 'approval' && item.kind !== 'question') return;
    try {
      await client.reply(engine, id, item.replyId, answer);
      const state = 'decision' in answer ? answer.decision === 'decline' ? 'declined' : 'approved' : 'answers' in answer ? 'answered' : 'dismissed';
      enqueue([{ type: 'item', item: { ...item, state } as AgentItem }]);
    } catch (error) { latest.current.onError(words(error, 'The answer did not arrive.')); }
  }, [client, engine, id, enqueue]);
  return { transcript, opening, stream, reconnect: useCallback(() => setAttempt(value => value + 1), []), begin, reply };
}
