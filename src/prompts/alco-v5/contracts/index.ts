import type { CompiledSwarmTask } from '../../../types/swarm';
import {
  ALCO_V41_AGENT_SOUL,
  ALCO_V41_AGENT_SOUL_VERSION,
  ALCO_V41_COGNITIVE_MODES_CONTRACT,
  ALCO_V41_COGNITIVE_MODES_VERSION,
  ALCO_V41_PRO_CONTRACT,
  ALCO_V41_PRO_CONTRACT_VERSION,
  ALCO_V41_SEARCH_CURIOSITY_CONTRACT,
  ALCO_V41_SEARCH_CURIOSITY_VERSION,
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT,
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT_VERSION,
  getAlcoV41SearchCuriosityContract,
} from '../../alco-v4-1';
import { rebrandAlcoV41Text } from '../legacySource';

export { ALCO_V5_TEMPORAL_AUTHORITY, ALCO_V5_TEMPORAL_AUTHORITY_VERSION } from './temporalAuthority';

export const ALCO_V5_AGENT_SOUL_VERSION = 'alco-v5-agent-soul.1' as const;
export const ALCO_V5_COGNITIVE_MODES_VERSION = 'alco-v5-cognitive-modes.1' as const;
export const ALCO_V5_PRO_CONTRACT_VERSION = 'alco-v5-pro-contract.1' as const;
export const ALCO_V5_SEARCH_CURIOSITY_VERSION = 'alco-v5-search-curiosity.1' as const;
export const ALCO_V5_UNIVERSAL_TOOL_BOUNDARY_VERSION = 'alco-v5-universal-tool-boundary.1' as const;

function replaceVersion(value: string, previous: string, next: string): string {
  return rebrandAlcoV41Text(value).replace(rebrandAlcoV41Text(previous), next);
}

export const ALCO_V5_AGENT_SOUL = replaceVersion(
  ALCO_V41_AGENT_SOUL,
  ALCO_V41_AGENT_SOUL_VERSION,
  ALCO_V5_AGENT_SOUL_VERSION,
);

export const ALCO_V5_COGNITIVE_MODES_CONTRACT = replaceVersion(
  ALCO_V41_COGNITIVE_MODES_CONTRACT,
  ALCO_V41_COGNITIVE_MODES_VERSION,
  ALCO_V5_COGNITIVE_MODES_VERSION,
);

export const ALCO_V5_PRO_CONTRACT = replaceVersion(
  ALCO_V41_PRO_CONTRACT,
  ALCO_V41_PRO_CONTRACT_VERSION,
  ALCO_V5_PRO_CONTRACT_VERSION,
);

export const ALCO_V5_SEARCH_CURIOSITY_CONTRACT = replaceVersion(
  ALCO_V41_SEARCH_CURIOSITY_CONTRACT,
  ALCO_V41_SEARCH_CURIOSITY_VERSION,
  ALCO_V5_SEARCH_CURIOSITY_VERSION,
);

export function getAlcoV5SearchCuriosityContract(
  task: Pick<CompiledSwarmTask, 'roleClass'>,
): string {
  return replaceVersion(
    getAlcoV41SearchCuriosityContract(task as CompiledSwarmTask),
    ALCO_V41_SEARCH_CURIOSITY_VERSION,
    ALCO_V5_SEARCH_CURIOSITY_VERSION,
  );
}

export const ALCO_V5_UNIVERSAL_TOOL_BOUNDARY = replaceVersion(
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT,
  ALCO_V41_UNIVERSAL_TOOL_CONTRACT_SLOT_VERSION,
  ALCO_V5_UNIVERSAL_TOOL_BOUNDARY_VERSION,
);
