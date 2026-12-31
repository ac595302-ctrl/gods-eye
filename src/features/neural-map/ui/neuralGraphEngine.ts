export type NeuralGraphEngineHandle = {
  invalidate?: () => void;
  camera?: () => import('three').Camera | undefined;
  canvas?: () => HTMLCanvasElement | undefined;
  /** Draw and read in the same task, before WebGL discards its non-preserved drawing buffer. With a camera,
   * draws that view instead, then redraws the operator's own camera before returning, so the view on screen never changes. */
  readFrame?: (read:(canvas:HTMLCanvasElement)=>void, camera?:import('three').Camera) => boolean;
  /** Draws the view of `camera` at `width`×`height` pixels, passes the canvas to `read`, then restores the renderer's
   * size and redraws the operator's own camera, all in one task. Used by timelapse export. */
  renderAt?: (width:number, height:number, camera:import('three').Camera, read:(canvas:HTMLCanvasElement)=>void) => boolean;
  /** Moves the map's own nodes. `temporary` marks an arrangement shown as a view (By type): it is never saved as the
   * map's layout, and the next permanent move ends it (neuralArrangementHold.ts). `animate` glides the records to their new
   * places (neuralPlacementGlide.ts) unless the operator asked the system for less motion. */
  applyPositions?: (positions:Map<string,[number,number,number]>, options?:{temporary?:boolean;animate?:boolean;frame?:boolean}) => void;
  /** Saves made while a temporary arrangement is shown write the map's own placement through this hold. */
  arrangement?: import('./neuralArrangementHold').NeuralArrangementHold;
  /** Draws at this fraction of the renderer's normal pixel ratio (1 = normal). Used while the camera moves a very large
   * Build, so motion stays smooth on high-density screens; the full resolution returns when the camera stops. */
  setRenderScale?: (scale:number) => void;
  cameraPosition: (...args: unknown[]) => unknown;
  /** Track an intentional whole-corpus fit until navigation takes over. */
  fitConnection?: (duration:number) => boolean;
  fitCorpus?: (duration:number, closingReader?: boolean) => boolean;
  scene?: () => { children?: unknown[] } | null;
  controls?: () => {
    enabled?: boolean;
    enableRotate?: boolean;
    enablePan?: boolean;
    enableZoom?: boolean;
    enableDamping?: boolean;
    dampingFactor?: number;
    screenSpacePanning?: boolean;
    update?: () => void;
  } | null;
  disposeSceneObjects: () => void;
};
