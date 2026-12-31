declare module 'd3-octree' {
  export interface OctreeLeaf<T> { data: T; next?: OctreeLeaf<T> }
  export type OctreeNode<T> = Array<OctreeNode<T> | undefined> | OctreeLeaf<T>;
  export interface Octree<T> {
    root(): OctreeNode<T> | undefined;
    extent(): [[number, number, number], [number, number, number]] | undefined;
    visitAfter(callback: (node: OctreeNode<T>) => void): this;
  }
  export function octree<T>(nodes: T[], x: (node: T) => number, y: (node: T) => number, z: (node: T) => number): Octree<T>;
}
