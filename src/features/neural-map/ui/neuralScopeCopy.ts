export type NeuralScope = 'entity' | 'logistics' | 'causality' | 'appdata';

export const NEURAL_SCOPE_TAB_COPY: Record<NeuralScope, { id: string; label: string; goal: string }[]> = {
  entity: [
    { id: 'graph', label: 'Graph', goal: 'Relationship mapping and entity resolution.' },
    { id: 'clusters', label: 'Clusters', goal: 'Community structure and repeated relationship neighborhoods.' },
    { id: 'staging', label: 'Staging', goal: 'Review draft entities before committing them.' },
  ],
  logistics: [
    { id: 'flows', label: 'Flows', goal: 'Process movement, dependencies, and handoffs.' },
    { id: 'constraints', label: 'Constraints', goal: 'Bottlenecks, blockers, resources, and failure points.' },
    { id: 'routes', label: 'Routes', goal: 'Pathways between actors, systems, locations, and tasks.' },
  ],
  causality: [
    { id: 'drivers', label: 'Drivers', goal: 'Root causes, incentives, and trigger events.' },
    { id: 'effects', label: 'Effects', goal: 'Second-order consequences and feedback loops.' },
    { id: 'confidence', label: 'Confidence', goal: 'Evidence strength, uncertainty, and rival explanations.' },
  ],
  appdata: [
    { id: 'browse', label: 'Browse', goal: 'Inspect app data before staging it.' },
    { id: 'selected', label: 'Selected', goal: 'Curate exact app data packets for import.' },
    { id: 'all', label: 'Everything', goal: 'Stage all available app blackboard and feature data.' },
  ],
};
