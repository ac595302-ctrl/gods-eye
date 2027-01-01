import {protectArticles} from '../../../global-feed/runtime/protectArticle';
import type {InvestigationContext} from '../../../../shared/investigationContext';
import type {CapturedSourceReference} from '../../../../shared/sourceDependencies';
import type { ResearchProject, SavedResearchConversation } from '../../../../shared/researchConversations';
import type { ResearchRunRequest } from '../../../../shared/externalResearch';
import type { IntelInvestigation } from '../../../../shared/intelInvestigation';
import type {ResearchGoal,ResearchGoalCommand} from '../../../../shared/researchGoal';
const base = '/api/connectors/research/conversations';
type InvestigationUpdate={id:string;investigation:IntelInvestigation};
const investigationListeners=new Set<(value:InvestigationUpdate)=>void>();
/** Same-window notifications after a successful save; no polling or extra source reads. */
export function onInvestigationSaved(listener:(value:InvestigationUpdate)=>void){
  investigationListeners.add(listener);
  return ()=>{investigationListeners.delete(listener);};
}
async function request<T>(url: string, body?: unknown, signal: AbortSignal | null = AbortSignal.timeout(10000)): Promise<T> {
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) {
    // The server says why it refused; show that rather than a status number.
    const reason = (await response.json().catch(() => null))?.error;
    throw new Error(typeof reason === 'string' && reason ? reason : 'Saved chats could not be updated.');
  }
  return await response.json() as T;
}
// Conversations read in this app session, newest last (bounded). Reopening Intel Search or Ask Feed shows the last read
// copy at once instead of waiting for the server read (owner, 26 Nov 2026: restoring the conversation took too long);
// the server read still runs and replaces it.
const recent = new Map<string, SavedResearchConversation>();
function remember(chat: SavedResearchConversation) {
  if (!chat || typeof chat.id !== 'string') return;
  recent.delete(chat.id); recent.set(chat.id, chat);
  while (recent.size > 6) recent.delete(recent.keys().next().value as string);
}
export const conversationClient = {
  references:(context:InvestigationContext,signal?:AbortSignal)=>request<{references:Array<{id:string;title:string;updatedAt:string;archived:boolean;references:CapturedSourceReference[]}>}>(base+'/references',context,signal),
  async goal(id:string,command:ResearchGoalCommand,signal:AbortSignal):Promise<{goal:ResearchGoal|null;note:string}>{
    const response=await fetch(`${base}/${encodeURIComponent(id)}/goal`,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(command),signal});
    const text=await response.text();if(text.length>8000)throw Error('Native goal response exceeded its display budget.');
    let payload:any;try{payload=JSON.parse(text);}catch{throw Error('Native goal status returned unsupported data. Your research conversation remains available.');}
    if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Native goal status returned unsupported data. Your research conversation remains available.');
    if(!response.ok)throw Error(typeof payload.error==='string'?payload.error:'Native goal could not be updated.');
    const {researchWire}=await import('./researchWire'),parsed=researchWire.goal.nullable().safeParse(payload.goal);
    if(!parsed.success)throw Error('Native goal status returned unsupported data. Your research conversation remains available.');
    return {goal:parsed.data,note:String(payload.note||'').slice(0,400)};
  },
  list: (signal?: AbortSignal) => request<{ projects: ResearchProject[]; conversations: SavedResearchConversation[] }>(base, undefined, signal),
  summary: (id: string, signal?: AbortSignal) => request<Pick<SavedResearchConversation, 'id' | 'title' | 'projectId' | 'updatedAt' | 'archived'>>(`${base}/${encodeURIComponent(id)}/summary`, undefined, signal),
  createProject: (name: string, workspace: string, conversationIds?: string[]) => request<ResearchProject>(`${base}/projects`, { name, workspace, ...(conversationIds?.length ? { conversationIds } : {}) }),
  renameProject: (id: string, name: string) => request<ResearchProject>(`${base}/projects/${encodeURIComponent(id)}/update`, { name }),
  /** The project goes; its chats move to the project `into`, with their dates. */
  removeProject: (id: string, into: string) => request<{ project: ResearchProject; moved: string[] }>(`${base}/projects/${encodeURIComponent(id)}/delete`, { into }),
  /** Runs of plans whose steps the app ran one at a time, from all chats, newest first. */
  flowRuns: (signal?: AbortSignal) => request<{ runs: import('../../../../shared/intelFlow').SavedFlowRun[] }>(`${base}/runs/steps`, undefined, signal).then(value => value.runs),
  create: (projectId: string, title: string) => request<SavedResearchConversation>(base, { projectId, title }),
  read: (id: string, signal?: AbortSignal) => request<SavedResearchConversation>(`${base}/${encodeURIComponent(id)}`, undefined, signal).then(chat => { remember(chat); return chat; }),
  /** The copy read or saved earlier in this app session, if any: shown at once when a view reopens, then refreshed. */
  peek: (id: string): SavedResearchConversation | undefined => recent.get(id),
  update: (id: string, patch: { title?: string; archived?: boolean; projectId?: string }) => request<SavedResearchConversation>(`${base}/${encodeURIComponent(id)}/update`, patch),
  saveInvestigation: async (id: string, value: IntelInvestigation) => {
    for (const {context} of value.annotations) {
      if (context?.kind==='article') protectArticles([{url:context.url}]);
      if (context?.kind==='memory') protectArticles([{objectId:context.objectId}]);
    }
    const saved=await request<SavedResearchConversation>(`${base}/${encodeURIComponent(id)}/investigation`, value);
    if(saved.investigation)for(const listener of investigationListeners){
      try{listener({id:saved.id,investigation:saved.investigation});}catch{/* An observer cannot invalidate a completed server save. */}
    }
    return saved;
  },
  fork: (id: string) => request<SavedResearchConversation>(`${base}/${encodeURIComponent(id)}/fork`, {}),
  remove: (id: string) => request<{ status: 'trashed'; trashVersion: string }>(`${base}/${encodeURIComponent(id)}/delete`, { confirm: true }),
  export: (id: string) => request<{ schema: string; conversation: SavedResearchConversation }>(`${base}/${encodeURIComponent(id)}/export`),
  compact: (id: string, summary: string) => request<SavedResearchConversation>(`${base}/${encodeURIComponent(id)}/context`, { summary }),
  nativeCompact: (id: string, selection: ResearchRunRequest) => request<{ status: string; conversation: SavedResearchConversation }>(`${base}/${encodeURIComponent(id)}/native-compact`, { requestKey: crypto.randomUUID(), engine: selection.engine, model: selection.model, ...(selection.effort ? { effort: selection.effort } : {}), scope: selection.scope, question: 'Compact native context' }, selection.engine === 'codex' ? null : AbortSignal.timeout(180000)),
  nativeFeedCompact: (id: string, selection: Pick<ResearchRunRequest, 'engine' | 'model' | 'effort' | 'workspaceId' | 'pluginToolIds' | 'allowUiControl' | 'surface' | 'intelWorkflow'>) => request<{ status: string; conversation: SavedResearchConversation }>(`${base}/${encodeURIComponent(id)}/feed/native-compact`, selection, selection.engine === 'codex' ? null : AbortSignal.timeout(180000)),
};
