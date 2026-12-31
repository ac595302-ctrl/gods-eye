import type {Connection} from '../../../store/useEntityStore';
export type NeuralGraphLink = {
  source: string;
  target: string;
  label: string;
  strength: number;
  connection: Connection;
  isInferred: boolean;
  isVisualAffinity?: boolean;
};

export type NeuralGraphModeScope = 'entity' | 'logistics' | 'causality' | 'appdata';
export type NeuralGraphVisibilityMode = 'connected' | 'high-signal' | 'entities-events' | 'evidence' | 'all';

export type NeuralGraphModeNode = {
  id: string;
  name?: string;
  entity?: {
    type?: string;
    aliases?:string[];
    source?: string;
    metadata?: Record<string, unknown>;
  };
};

export type NeuralGraphModeLink = {
  source: string | { id?: string };
  target: string | { id?: string };
  label?: string;
  strength?: number;
  isInferred?: boolean;
  isVisualAffinity?: boolean;
  connection?: {
    label?: string;
    evidence?: string;
    confidence?: number;
    status?: string;
    relationType?: string;
    metadata?: Record<string, unknown>;
  };
};

export type NeuralGraphModeData<
  Node extends NeuralGraphModeNode = NeuralGraphModeNode,
  Link extends NeuralGraphModeLink = NeuralGraphModeLink,
> = {
  nodes: Node[];
  links: Link[];
};

export type NeuralCluster = {
  id: string;
  label: string;
  nodeIds: string[];
  edgeCount: number;
  density: number;
  basis: 'structural' | 'dataset' | 'source' | 'domain';
  method?: 'weighted-community' | 'semantic-fallback';
  semanticDimension?: 'event' | 'publication' | 'story' | 'topic' | 'domain' | 'dataset';
  representativeNodeIds?: string[];
  distinguishingTerms?: string[];
  confidence?: number;
  relevance?: 'event' | 'coverage' | 'context';
  loadedMemberCount?: number;
  cohesion?:number;
  sharedTerms?:string[];
};
