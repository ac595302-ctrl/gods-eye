import type { CompiledSwarmTask } from './swarm';

export interface AlcoV5CognitionBinding {
  systemId: 'alco_v5';
  profileId: string;
  profileVersion: string;
  roleClass: CompiledSwarmTask['roleClass'];
  staticProfileHash?: string;
  worldModelSelectionHash?: string;
  promptAssemblerVersion: string;
  cachePolicy: 'global_role_prefix';
}

export type AlcoV5CompiledSwarmTask = CompiledSwarmTask & {
  cognition: AlcoV5CognitionBinding;
};

export interface AlcoV5RuntimeStateSnapshot {
  blackboard?: unknown;
  meaningState?: unknown;
  jepaState?: unknown;
  curiosityState?: unknown;
  requirementLedger?: unknown;
  evidenceLedger?: unknown;
  contradictionLedger?: unknown;
}
