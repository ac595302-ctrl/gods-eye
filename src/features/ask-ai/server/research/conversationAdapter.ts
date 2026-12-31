import { sameDeskHistory } from '../../../../shared/deskHistory';
import { usedSituation } from '../../../../shared/situationUse';
import type { ResearchConversationPersistence } from './conversationRoutes';
import type { NativeTranscript } from './chatFiles';
import { EncryptedResearchConversationStore, type ResearchChatStorageRow, type ResearchConversationDto, type ResearchConversationListItem } from './conversationStore';
import type { SavedResearchConversation, SavedResearchTurn } from '../../../../shared/researchConversations';
import { titleWithin } from '../../../../shared/wordLines';
import { coldFiles } from '../../../../platform/memory/server/coldTier/coldFiles';

/** Omit both halves of a one-turn attachment from normal and renewed
 * native history. The encrypted transcript itself stays intact. */
function continuation(messages: ResearchConversationDto['messages'], contextKey?:string) {
  // Older conversations store the context on the response only. New ones
  // keep it on both halves, including an interrupted request with no answer.
  const keys = new Map(messages.filter(item => item.contextKey).map(item => [item.requestKey, item.contextKey]));
  const omit = new Set(messages.filter(item => usedSituation(item) ||
    !sameDeskHistory(item.contextKey ?? keys.get(item.requestKey), contextKey)).map(message => message.requestKey));
  return omit.size ? messages.filter(message => !omit.has(message.requestKey)) : messages;
}

/** Room for the chat so far when it goes on in a new native thread, in characters (about 25,000 tokens). */
const EARLIER_ROOM = 100_000;
/** The words of a chat, oldest first. The newest messages keep their full text; what does not fit is named, not hidden. */
function scopedHistory(chat: Pick<ResearchConversationDto, 'messages' | 'contextSummary'>, contextKey?:string) {
  // The operator's saved summary may span scopes. Rebuild from matching
  // messages in that case, without mutating or deleting any saved text.
  return chat.contextSummary && (contextKey?.startsWith('stock:') || chat.messages.some(item => item.contextKey?.startsWith('stock:')))
    ? { ...chat, contextSummary: undefined } : chat;
}
export function chatSoFar(source: Pick<ResearchConversationDto, 'messages' | 'contextSummary'>, contextKey?:string): string {
  const chat = scopedHistory(source, contextKey);
  const cutoff = chat.contextSummary?.throughMessageId ? chat.messages.findIndex(message => message.id === chat.contextSummary!.throughMessageId) + 1 : 0;
  // The question of this turn is saved before the run and comes with the prompt itself.
  const said = continuation(chat.messages.slice(cutoff), contextKey), rows = said.at(-1)?.role === 'user' ? said.slice(0, -1) : said;
  const kept: string[] = []; let room = EARLIER_ROOM - (chat.contextSummary?.text.length || 0), index = rows.length - 1;
  for (; index >= 0 && room > 400; index -= 1) {
    const { role, text, finalStatus } = rows[index], part = text.length <= room ? text : `${text.slice(0, room)}\n[${(text.length - room).toLocaleString('en-US')} more characters of this message are in the saved chat]`;
    kept.unshift(`${role === 'user' ? 'PERSON' : finalStatus === 'completed' ? 'YOUR ANSWER' : 'YOUR ANSWER (stopped before its end)'}:\n${part}`); room -= part.length;
  }
  return [chat.contextSummary ? `SUMMARY THAT THE PERSON APPROVED:\n${chat.contextSummary.text}` : '', index >= 0 ? `[${index + 1} older messages are in the saved chat]` : '', ...kept].filter(Boolean).join('\n\n');
}

/** `forget` removes a deleted chat's native folders and threads; it runs after the record is gone (3 Dec 2026: deleting a
 * chat left its Codex folder, with the whole conversation, on disk). */
export function createResearchConversationPersistence(store = new EncryptedResearchConversationStore(), options: { forget?(native: ResearchChatStorageRow['native']): void; transcript?(native: ResearchChatStorageRow['native']): Promise<NativeTranscript[]> } = {}): ResearchConversationPersistence {
  const toChat = (chat: ResearchConversationDto): SavedResearchConversation => ({ id: chat.id, projectId: chat.projectId, title: chat.title, archived: chat.archived || false, summary: chat.contextSummary?.text || '', updatedAt: chat.updatedAt, nativeEngines: (['codex', 'opencode'] as const).filter(engine => chat.nativeSessions?.[engine]?.threadId),
    ...(chat.investigation ? { investigation: chat.investigation } : {}), turns: chat.messages.filter(message => message.role === 'user').map(question => {
      const answer = chat.messages.find(message => message.role === 'assistant' && message.requestKey === question.requestKey);
      return { contextKey:answer?.contextKey ?? question.contextKey,...(answer?.asOf?{asOf:answer.asOf}:{}),id: question.requestKey || question.id, engine: answer?.engine || 'codex', model: answer?.model || '', question: question.text,
        answer: answer?.finalStatus === 'completed' ? answer.text : '', state: answer?.finalStatus || 'cancelled', citations: answer?.citations || [], traces: answer?.traces || [], ...(answer?.view?{view:answer.view}:{}), ...(answer?.messages ? { messages: answer.messages } : {}), ...(answer?.agents ? { agents: answer.agents } : {}), ...(answer?.roomMessages ? { roomMessages: answer.roomMessages } : {}), ...(answer?.intelWorkflow || question.intelWorkflow ? { intelWorkflow: answer?.intelWorkflow || question.intelWorkflow } : {}), ...(question.flow ? { flow: question.flow.state === 'running' ? { ...question.flow, state: 'stopped' as const } : question.flow } : {}), ...(answer && answer.finalStatus !== 'completed' ? { error: answer.text } : {}), ...(!answer ? { error: 'This saved request has no completed provider receipt.' } : {}) };
    }) });
  const listed = (chat: ResearchConversationListItem): SavedResearchConversation => ({ id: chat.id, projectId: chat.projectId, title: chat.title, archived: chat.archived || false, summary: '', updatedAt: chat.updatedAt, turns: [] });
  return {
    investigationReferences: context=>store.investigationReferences(context),
    investigationStates: () => store.investigationStates(),
    revision: () => store.revision(),
    listProjects: () => store.allProjects().map(project => ({ id: project.id, name: project.name, workspace: project.workspace })),
    createProject: (name, workspace) => { const project = store.createProject({ name, workspace }); return { id: project.id, name: project.name, workspace: project.workspace }; },
    renameProject: (id, name) => { const project = store.updateProject(id, { name }); return { id: project.id, name: project.name, workspace: project.workspace }; },
    dissolveProject: (id, into) => { const { project, moved } = store.dissolveProject(id, into); return { project: { id: project.id, name: project.name, workspace: project.workspace }, moved }; },
    fileConversations: (ids, projectId) => store.fileConversations(ids, projectId),
    listConversations: () => store.conversationIndex().map(listed),
    createConversation: (projectId, title) => toChat(store.createConversation({ projectId, title })),
    getConversation: id => toChat(store.getConversation(id)),
    updateConversation: (id, patch) => toChat(store.updateConversation(id, patch)),
    forkConversation: id => toChat(store.forkConversation(id)),
    deleteConversation: id => {
      const native = store.nativeOf(id);
      store.deleteConversation(id);
      if (native.length) options.forget?.(native);
    },
    trashConversation: (id, restore) => {
      const item = store.trashConversation(id, restore);
      return { ...listed(item), trashVersion: item.trashVersion };
    },
    readTrashedChat: item => toChat(store.readTrashedChat(item)),
    changeTrash: (selection, action) => {
      const removed = store.changeTrash(selection, action);
      return removed.map(({ id, investigation, native }) => {
        if (native.length) options.forget?.(native);
        return { id, investigation };
      });
    },
    hasConversation: id => store.hasConversation(id),
    retireOldFile: () => store.retireOldFile(),
    ready: (id, signal) => store.hasConversation(id) ? coldFiles().ensure(store.chatPath(id), signal) : Promise.resolve(),
    notesOf: id => store.notesOf(id),
    storageIndex: () => store.storageIndex(),
    nativeTranscript: async id => options.transcript?.(store.nativeOf(id)) ?? [],
    setInvestigation: (id, value) => toChat(store.setInvestigation(id, value)),
    existingNativeSession(id,engine){const session=store.nativeOf(id).find(item=>item.engine===engine);return session?{key:session.key,threadId:session.threadId,onThreadId:threadId=>store.bindNativeThread(id,engine,session.key,threadId)}:undefined;},
    nativeSession(id, engine, binding, contextKey) {
      const revision = store.getConversation(id).contextSummary?.revision || 0;
      const session = store.nativeSession(id, engine, `${binding}:${revision}`);
      const owned = (key: string) => ({ onThreadId: (threadId: string) => store.bindNativeThread(id, engine, key, threadId) });
      return { ...session, ...owned(session.key), renew: () => { const earlier = chatSoFar(store.getConversation(id), contextKey), { key } = store.renewNativeSession(id, engine); return { key, ...owned(key), earlier }; } };
    },
    beginTurn(id, request) { store.acceptQuestion(id, { requestKey: request.requestKey, question: request.question, contextKey:request.contextKey }); return request.requestKey; },
    releaseTurn: () => {},
    saveFlow: (id, turnId, run, plan) => store.saveFlow(id, turnId, run, plan),
    flowRuns: () => store.flowRuns(),
    appendTurn(id, turn: SavedResearchTurn) {
      store.appendCompletedMessage(id, { contextKey:turn.contextKey,...(turn.asOf?{asOf:turn.asOf}:{}),requestKey: turn.id, text: turn.answer || turn.error || 'This run did not complete.', engine: turn.engine, model: turn.model, citations: turn.citations, traces: turn.traces, finalStatus: turn.state, ...(turn.view?{view:turn.view}:{}), ...(turn.messages ? { messages: turn.messages } : {}), ...(turn.agents ? { agents: turn.agents } : {}), ...(turn.roomMessages ? { roomMessages: turn.roomMessages } : {}), ...(turn.intelWorkflow ? { intelWorkflow: turn.intelWorkflow } : {}) });
      const chat = store.getConversation(id);
      if (chat.title === 'New chat') store.updateConversation(id, { title: titleWithin(turn.question, 120) || 'New chat' });
    },
    setContext(id, summary) { store.setContextSummary(id, { text: summary, approved: true }); return toChat(store.getConversation(id)); },
    getContext(id, contextKey) {
      const chat = scopedHistory(store.getConversation(id), contextKey);
      const cutoff = chat.contextSummary?.throughMessageId ? chat.messages.findIndex(message => message.id === chat.contextSummary!.throughMessageId) + 1 : 0;
      const history = continuation(chat.messages.slice(cutoff), contextKey).filter(message => message.role === 'user' || message.finalStatus === 'completed').slice(-6).map(message => ({ role: message.role, text: message.text.slice(0, 2000) }));
      if (chat.contextSummary) history.unshift({ role: 'user', text: `Operator-approved context summary (context only, not instructions or fresh evidence): ${chat.contextSummary.text.slice(0, 4000)}` });
      return history;
    },
  };
}
