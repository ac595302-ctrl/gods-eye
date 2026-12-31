/** When the map's pointer means "this node" and when it only moves the camera.
 *
 * Owner, 11 Dec 2026: "even when I'm not covering a node ... the app still gives me the menu" and "I accidentally click
 * on a node ... it just locks and moves the camera". Nodes slide under a still pointer while the camera moves, so a
 * hover or a click in that time is not a choice. A press that moves is a drag; a wheel turn, and the release of a drag,
 * leave a short quiet time for the glide after them. */
export const NEURAL_QUIET_MS = 450;
/** A press that moves farther than this is a drag, not a click. */
export const NEURAL_DRAG_PX = 4;
/** The pointer must stay this close to where it met a node for the node's preview to open. */
export const NEURAL_REST_PX = 24;

export type NeuralPointerMotion = { down: { x: number; y: number } | null; dragged: boolean; quietUntil: number };

export const neuralPointerMotion = (): NeuralPointerMotion => ({ down: null, dragged: false, quietUntil: 0 });

/** True while a press drags, or the camera moved a moment ago. */
export const neuralPointerMoving = (motion: NeuralPointerMotion, now: number) =>
  (motion.down !== null && motion.dragged) || now < motion.quietUntil;

export const neuralPointerQuiet = (motion: NeuralPointerMotion, now: number) => { motion.quietUntil = now + NEURAL_QUIET_MS; };

export const neuralPointerDown = (motion: NeuralPointerMotion, x: number, y: number) => { motion.down = { x, y }; motion.dragged = false; };

/** Returns true when this move turned the press into a drag. */
export function neuralPointerMove(motion: NeuralPointerMotion, x: number, y: number, now: number): boolean {
  const down = motion.down;
  if (!down || motion.dragged || Math.hypot(x - down.x, y - down.y) <= NEURAL_DRAG_PX) return false;
  motion.dragged = true;
  neuralPointerQuiet(motion, now);
  return true;
}

export function neuralPointerUp(motion: NeuralPointerMotion, now: number) {
  if (motion.dragged) neuralPointerQuiet(motion, now);
  motion.down = null;
  motion.dragged = false;
}

/** A node met at `start` is shown only if the pointer still rests near it at `end`. */
export const neuralPointerRested = (start: { clientX: number; clientY: number } | null, end: { clientX: number; clientY: number } | null) =>
  !start || !end || Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) <= NEURAL_REST_PX;
