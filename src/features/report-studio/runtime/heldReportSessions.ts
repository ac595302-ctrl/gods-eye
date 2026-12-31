import { PostDrafts } from './postDrafts';
import type { ResearchDraftHolder } from '../../ask-ai/ui/research/ResearchPanel';
import { researchClient } from '../../ask-ai/ui/research/researchClient';
import type { InvestigationReport } from '../../../shared/investigationReport';
import type { ReportResearchMode } from './reportWorkflow';
import type { StudioReport } from '../contracts/report';
import type { ReportStyle } from './reportFormats';

/**
 * What a report tab holds that is not saved yet (F-466, 21 Dec 2026): its unsent question and files, the material it was
 * started from, and its choices. Moving Report Studio to its own OS window, or back, draws the tab again in another
 * document; the new copy continues here. Owner: this page's Report Studio. Bound: one entry for each open tab, at most
 * MAX_HELD. Clean-up: closing the tab drops its entry and removes its uploaded files from the server (which also forgets
 * them after a time by itself). Recovery: none is needed; a reload starts with the saved report and chat.
 */
export type HeldReportSession = {
  draft: ResearchDraftHolder;
  postDrafts: PostDrafts;
  reportContext?:StudioReport;
  imported?: unknown; evidence?: InvestigationReport | null; asOf?: string; mode?: ReportResearchMode; style?: ReportStyle; reading?: boolean; compose?: boolean;
};
const MAX_HELD = 24;
const held = new Map<string, HeldReportSession>();

export function heldReportSession(key: string): HeldReportSession {
  let session = held.get(key);
  if (!session) {
    session = { draft: { current: null }, postDrafts: new PostDrafts() };
    held.set(key, session);
    if (held.size > MAX_HELD) forgetReportSession(held.keys().next().value!);
  }
  return session;
}

/** Closing a tab ends its unsent work. */
export function forgetReportSession(key: string) {
  const session = held.get(key);
  held.delete(key);
  for (const file of session?.draft.current?.attachments ?? []) void researchClient.removeAttachment?.(file.id).catch(() => undefined);
}
