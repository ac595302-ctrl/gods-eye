declare module 'd3-force-3d' {
  export interface SimulationNode { index?: number; x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number; }
  export interface Force { (alpha: number): void; initialize?(nodes: SimulationNode[], random?: () => number, dimensions?: number): void; }
  export interface Simulation { stop(): this; tick(iterations?: number): this; force(name: string, force: Force): this; alphaDecay(value: number): this; velocityDecay(value: number): this; }
  export function forceSimulation(nodes: SimulationNode[], dimensions?: number): Simulation;
  export function forceManyBody(): Force & { strength(value: number): ReturnType<typeof forceManyBody>; distanceMax(value: number): ReturnType<typeof forceManyBody> };
  export function forceLink(links: {source: number | SimulationNode; target: number | SimulationNode}[]): Force & { distance(value: number): ReturnType<typeof forceLink> };
  export function forceCollide<N extends SimulationNode = SimulationNode>(radius?: number | ((node: N) => number)): Force & { strength(value: number): ReturnType<typeof forceCollide>; iterations(value: number): ReturnType<typeof forceCollide> };
  export function forceCenter(x?: number, y?: number, z?: number): Force;
}
