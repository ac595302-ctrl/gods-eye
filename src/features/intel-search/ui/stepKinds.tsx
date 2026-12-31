import type { LucideIcon } from 'lucide-react';
import { BookOpen, Calculator, ClipboardCheck, FileSpreadsheet, ListOrdered, Network, PenLine, Search, ShieldQuestion, Waypoints } from 'lucide-react';
import type { IntelWorkflow } from '../../../shared/intelWorkflow';
import { intelRoleLabels } from './intelRoleLabels';

export type IntelRole = IntelWorkflow['nodes'][number]['role'];
/** What each kind of step does, in a person's words. The role IDs and the full instructions stay with the server. */
export const STEP_KINDS: Record<IntelRole, { name: string; does: string; Icon: LucideIcon; task: string }> = {
  'alco-executive-orchestrator': { name: intelRoleLabels['alco-executive-orchestrator'], does: 'Splits the question, keeps the plan and writes the answer.', Icon: Waypoints, task: 'Decide what evidence the question needs. Keep a short plan and name what stays uncertain.' },
  'discovery-search-scout': { name: intelRoleLabels['discovery-search-scout'], does: 'Searches Memory, the news and the web.', Icon: Search, task: 'Find sources that answer the current question. Prefer the first publisher of a fact and note what was not found.' },
  'source-evidence-verifier': { name: intelRoleLabels['source-evidence-verifier'], does: 'Compares each claim with its sources and names what is not supported.', Icon: ClipboardCheck, task: 'Check that a source says each claim before the answer is written. Name contradictions, missing evidence and sources that disagree.' },
  'data-document-analyst': { name: intelRoleLabels['data-document-analyst'], does: 'Takes figures, units and dates out of documents and data.', Icon: FileSpreadsheet, task: 'Read the documents and tables of this question. Keep units, dates and the place of each figure.' },
  'entity-relationship-mapper': { name: intelRoleLabels['entity-relationship-mapper'], does: 'Finds who and what is involved, and how they are connected.', Icon: Network, task: 'Name the people, organizations and places of this question and the sourced links between them. Keep namesakes apart.' },
  'chronology-causality-analyst': { name: intelRoleLabels['chronology-causality-analyst'], does: 'Puts the events in order and tests what led to what.', Icon: ListOrdered, task: 'Put the events in order with their dates and sources. Separate sequence from cause, and name competing explanations.' },
  'adaptive-domain-specialist': { name: intelRoleLabels['adaptive-domain-specialist'], does: 'Works as a specialist on the part that you describe.', Icon: BookOpen, task: 'Investigate a focused part of the current question. Report evidence, uncertainty and dissent.' },
  'builder-tool-operator': { name: intelRoleLabels['builder-tool-operator'], does: 'Prepares calculations, tables and visuals for the answer.', Icon: Calculator, task: 'Calculate only from sourced figures and show the steps. Prepare a table or a visual when it explains more than text.' },
  'red-team-failure-auditor': { name: intelRoleLabels['red-team-failure-auditor'], does: 'Argues against the answer and looks for its weak points.', Icon: ShieldQuestion, task: 'Argue against the current answer. Name the weakest claim, what would change the conclusion and what was not checked.' },
  'synthesis-deliverable-compiler': { name: intelRoleLabels['synthesis-deliverable-compiler'], does: 'Turns the findings into one clear text.', Icon: PenLine, task: 'Join the findings into one clear answer. Keep disagreements and limits, and cite each claim.' },
};
/** The order in which steps are offered: the usual next ones first. */
export const OFFERED: IntelRole[] = ['discovery-search-scout', 'source-evidence-verifier', 'chronology-causality-analyst', 'entity-relationship-mapper', 'red-team-failure-auditor', 'data-document-analyst', 'adaptive-domain-specialist', 'builder-tool-operator', 'synthesis-deliverable-compiler'];
