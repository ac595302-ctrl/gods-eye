import { create } from 'zustand';
import { SkillNode, Edge, SkillPipeline } from '../types/harness';

export interface AgentSettings {
  model: string;
  temperature: number;
  personality: string;
  systemPrompt: string;
}

interface HarnessState {
  activePipeline: SkillPipeline;
  savedPipelines: SkillPipeline[];
  terminalLogs: { id: string; text: string; type: 'info' | 'error' | 'success' | 'command' | 'system' }[];
  
  selectedNodeId: string | null;
  agentSettings: AgentSettings;
  isFullscreen: boolean;
  isSidebarCollapsed: boolean;

  addNode: (node: SkillNode) => void;
  updateNodePosition: (id: string, position: { x: number; y: number }) => void;
  updateNodeConfig: (id: string, config: Record<string, any>) => void;
  removeNode: (id: string) => void;
  addEdge: (edge: Edge) => void;
  removeEdge: (id: string) => void;
  selectNode: (id: string | null) => void;
  updateAgentSettings: (settings: Partial<AgentSettings>) => void;
  
  toggleFullscreen: () => void;
  toggleSidebar: () => void;
  clearPipeline: () => void;
  
  appendTerminalLog: (text: string, type?: 'info' | 'error' | 'success' | 'command' | 'system') => void;
  clearTerminal: () => void;
}

const initialPipeline: SkillPipeline = {
  id: 'pipeline-active',
  name: 'Untitled Pipeline',
  description: '',
  nodes: [],
  edges: [],
  status: 'IDLE'
};

export const useHarnessStore = create<HarnessState>((set) => ({
  activePipeline: { ...initialPipeline },
  savedPipelines: [],
  selectedNodeId: null,
  isFullscreen: false,
  isSidebarCollapsed: false,
  agentSettings: {
    model: 'gemini-3.5-flash',
    temperature: 0.2,
    personality: 'tactical',
    systemPrompt: 'You are a tactical systems AI. Respond with extreme conciseness and strictly adhere to brutalist operational standards.'
  },
  terminalLogs: [
    { id: 'w0', text: '╭──────────────────────────────────────────────────╮', type: 'system' },
    { id: 'w1', text: '│                 TACTICAL BUILDER                 │', type: 'system' },
    { id: 'w2', text: '│                      v2.1.0                      │', type: 'system' },
    { id: 'w3', text: '╰──────────────────────────────────────────────────╯', type: 'system' },
    { id: 'w4', text: 'Welcome back, Operator!', type: 'success' },
    { id: 'w5', text: 'Agentic loop initialized. Awaiting natural language commands.', type: 'info' },
    { id: 'w6', text: 'Available subsystems: /registry, /scenes, /automation, /settings', type: 'info' },
    { id: 'w7', text: '────────────────────────────────────────────────────', type: 'system' }
  ],
  
  addNode: (node) => set((state) => ({
    activePipeline: {
      ...state.activePipeline,
      nodes: [...state.activePipeline.nodes, { ...node, config: node.config || {} }]
    }
  })),
  
  updateNodePosition: (id, position) => set((state) => ({
    activePipeline: {
      ...state.activePipeline,
      nodes: state.activePipeline.nodes.map(n => n.id === id ? { ...n, position } : n)
    }
  })),

  updateNodeConfig: (id, config) => set((state) => ({
    activePipeline: {
      ...state.activePipeline,
      nodes: state.activePipeline.nodes.map(n => n.id === id ? { ...n, config: { ...(n.config || {}), ...config } } : n)
    }
  })),

  removeNode: (id) => set((state) => ({
    activePipeline: {
      ...state.activePipeline,
      nodes: state.activePipeline.nodes.filter(n => n.id !== id),
      edges: state.activePipeline.edges.filter(e => e.source !== id && e.target !== id)
    },
    selectedNodeId: state.selectedNodeId === id ? null : state.selectedNodeId
  })),
  
  addEdge: (edge) => set((state) => ({
    activePipeline: {
      ...state.activePipeline,
      edges: [...state.activePipeline.edges, edge]
    }
  })),

  removeEdge: (id) => set((state) => ({
    activePipeline: {
      ...state.activePipeline,
      edges: state.activePipeline.edges.filter(e => e.id !== id)
    }
  })),

  selectNode: (id) => set({ selectedNodeId: id }),

  updateAgentSettings: (settings) => set((state) => ({
    agentSettings: { ...state.agentSettings, ...settings }
  })),

  toggleFullscreen: () => set((state) => ({ isFullscreen: !state.isFullscreen })),
  toggleSidebar: () => set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
  
  clearPipeline: () => set((state) => ({ activePipeline: { ...initialPipeline, id: `pipeline-${Date.now()}` }, selectedNodeId: null })),

  appendTerminalLog: (text, type = 'info') => set((state) => ({
    terminalLogs: [...state.terminalLogs, { id: Math.random().toString(36).substring(2, 9), text, type }]
  })),
  
  clearTerminal: () => set({ terminalLogs: [] })
}));
