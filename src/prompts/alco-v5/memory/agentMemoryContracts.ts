import type { CompiledSwarmTask } from '../../../types/swarm';
import {
  ALCO_V41_SHARED_MEMORY_CONTRACT,
  ALCO_V41_SHARED_MEMORY_CONTRACT_VERSION,
  getAlcoV41AgentMemoryContract,
} from '../../alco-v4-1';
import { rebrandAlcoV41Text } from '../legacySource';

export const ALCO_V5_SHARED_MEMORY_CONTRACT_VERSION = 'alco-v5-agent-memory.1' as const;

function rebrandMemory(value: string): string {
  return rebrandAlcoV41Text(value).replace(
    rebrandAlcoV41Text(ALCO_V41_SHARED_MEMORY_CONTRACT_VERSION),
    ALCO_V5_SHARED_MEMORY_CONTRACT_VERSION,
  );
}

export const ALCO_V5_SHARED_MEMORY_CONTRACT = rebrandMemory(ALCO_V41_SHARED_MEMORY_CONTRACT);

export function getAlcoV5AgentMemoryContract(
  task: Pick<CompiledSwarmTask, 'blueprintId' | 'roleClass'> & Partial<Pick<CompiledSwarmTask, 'dataReferences'>>,
): string {
  return rebrandMemory(getAlcoV41AgentMemoryContract({
    blueprintId: task.blueprintId,
    roleClass: task.roleClass,
    dataReferences: task.dataReferences ?? [],
  }));
}
