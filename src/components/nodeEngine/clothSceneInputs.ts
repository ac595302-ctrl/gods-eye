/** Immutable geometry of the built-in v1 simulation. The scene draws the same
 * obstacle that the solver used, including when an old v1 snapshot is opened. */
export const CLOTH_INPUTS_V1 = {
  side:56, width:2.4, frames:30, seconds:1.5, initialY:.75,
  sphere:{center:[0,-.2,0], radius:.62, collisionGap:.012},
} as const;
