import type { IntelWorkflow } from '../../../shared/intelWorkflow';

// Presentation only. Runtime role IDs and the server-owned V5 prompts are unchanged.
export const intelRoleLabels: Record<IntelWorkflow['nodes'][number]['role'], string> = {
  'alco-executive-orchestrator': 'Plan and answer',
  'discovery-search-scout': 'Find sources',
  'source-evidence-verifier': 'Check the evidence',
  'data-document-analyst': 'Read files and tables',
  'entity-relationship-mapper': 'Map people and links',
  'chronology-causality-analyst': 'Build the timeline',
  'adaptive-domain-specialist': 'Study one subject',
  'builder-tool-operator': 'Calculate and draw',
  'red-team-failure-auditor': 'Look for mistakes',
  'synthesis-deliverable-compiler': 'Write it together',
};
