import type { DeepThinkStage, DeepThinkStageId } from '../execution/deepThinkGraph';
import type { CompiledSwarmTask, SwarmCompilationResult } from '../../../../types/swarm';
import { planSwarmGraphExecution, type SwarmGraphRuntimeContext } from './swarmGraphRuntime';
import { bindAlcoV5Cognition } from '../../../../constants/alcoV5CognitionBindings';
import type { AlcoV5CompiledSwarmTask } from '../../../../types/alcoV5Runtime';



export function expandCompiledSwarmTasks(compilation: SwarmCompilationResult): CompiledSwarmTask[] {
  const labelCounts = new Map<string, number>();
  const v5Tasks = compilation.runtimeTasks.map(bindAlcoV5Cognition);
  for (const task of v5Tasks) {
    labelCounts.set(task.agentName, (labelCounts.get(task.agentName) || 0) + 1);
  }
  return v5Tasks.flatMap((task) => {
    const count = task.roleClass === 'orchestrator' ? 1 : Math.max(0, task.resolvedInstanceCount ?? 1);
    if (count === 0) return [];
    const duplicateLabel = (labelCounts.get(task.agentName) || 0) > 1;
    return Array.from({ length: count }, (_, index) => ({
      ...task,
      nodeId: count > 1 ? `${task.nodeId}::instance:${index + 1}` : task.nodeId,
      agentName: count > 1
        ? `${task.agentName} · ${index + 1}/${count}`
        : duplicateLabel
          ? `${task.agentName} · ${task.nodeId}`
          : task.agentName,
      resolvedInstanceCount: count,
    }));
  });
}


export interface AlcoV5ExecutionLayer {
  index: number;
  nodeIds: string[];
  tasks: AlcoV5CompiledSwarmTask[];
  parallel: boolean;
}

export interface AlcoV5ExecutionPlan {
  manifestId: string;
  manifestVersion: number;
  manifestHash: string;
  entryNodeIds: string[];
  terminalNodeIds: string[];
  activeNodeIds: string[];
  blockedNodeIds: string[];
  pendingApprovalNodeIds: string[];
  layers: AlcoV5ExecutionLayer[];
}




