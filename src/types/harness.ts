export interface GodsEyePlugin {
  id: string;
  name: string;
  category: 'INGESTION' | 'PROCESSING' | 'ACTION';
  inputs: Record<string, any>;
  outputs: Record<string, any>;
  execute: (inputs: Record<string, any>) => Promise<Record<string, any>>;
}

export interface SkillNode {
  id: string;
  pluginId: string;
  label: string;
  category: 'INGESTION' | 'PROCESSING' | 'ACTION';
  position: { x: number; y: number };
  config?: Record<string, any>;
}

export interface Edge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface SkillPipeline {
  id: string;
  name: string;
  description: string;
  nodes: SkillNode[];
  edges: Edge[];
  status: 'IDLE' | 'EXECUTING' | 'DEPLOYED' | 'ERROR';
}
