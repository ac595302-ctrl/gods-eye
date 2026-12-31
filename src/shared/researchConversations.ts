import type { ResearchAgentActivity, ResearchCitation, ResearchEngineId, ResearchTrace } from './externalResearch';
import type { ResearchMessage } from './researchMessages';
import type { IntelWorkflow } from './intelWorkflow';
import type { IntelInvestigation } from './intelInvestigation';
import type { ResearchView } from './researchView';
import type { AgentRoomMessage } from './agentCoordinationRoom';
export interface ResearchProject { id: string; name: string; workspace: string }
/** The project of a feature where a new chat goes: the first one that was made for it. The list has the newest first, and
 * taking that one sent every new chat of Intel Search into the project that a person made last (23 Dec 2026). */
export function homeProject<T extends ResearchProject>(projects: T[], workspace: string): T | undefined {
  return projects.filter(project => project.workspace === workspace).at(-1);
}
export interface SavedResearchTurn { id: string; engine: ResearchEngineId; model: string; question: string; answer: string; state: 'completed' | 'failed' | 'cancelled'; citations: ResearchCitation[]; traces: ResearchTrace[]; messages?: ResearchMessage[]; agents?: ResearchAgentActivity[]; roomMessages?: AgentRoomMessage[]; intelWorkflow?: IntelWorkflow; /** The run of the plan's steps, when the app ran them one at a time. */ flow?: import('./intelFlow').FlowRun; view?: ResearchView; contextKey?:string; /** The day the research stopped at (YYYY-MM-DD), when the turn ran as of a date. */ asOf?: string; error?: string }
export interface SavedResearchConversation { id: string; projectId: string; title: string; summary: string; updatedAt: string; turns: SavedResearchTurn[]; nativeEngines?: ResearchEngineId[]; archived?: boolean; investigation?: IntelInvestigation }
