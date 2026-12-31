/**
 * Moves the map's own records to a new placement over a short glide instead of in one frame (owner, 13 Dec 2026: the
 * nodes "just move suddenly without an animation" when By type, By connections or As connected is chosen).
 *
 * Each record leaves at zero speed, swings slightly past its place and settles (a damped spring, about 4 % past). Records
 * whose new place is nearest the middle of the new arrangement leave first and the outer ones follow, so the regrouping
 * travels outward. Every path bends a little to one side, so a crowd of records sweeps instead of sliding in straight
 * lines through each other. A new placement stops the glide where it is and starts from there.
 */
export type GlideAt = readonly [x: number, y: number, z: number];
export type GlideMove<T> = { node: T; from: GlideAt; to: GlideAt };
export type GlideStep<T> = {
  /** Puts one record at a point of its path. */
  place(node: T, at: GlideAt): void;
  /** Runs once a frame after every record of that frame is placed (links, captions, a redraw). */
  frame(): void;
  /** Runs once, after every record is at its new place. Not called when the glide is stopped. */
  done(): void;
};
export type GlideClock = { now(): number; requestAnimationFrame(run: (time: number) => void): number; cancelAnimationFrame(id: number): void };
export type Glide = { stop(): void; readonly running: boolean };

/** One record's own travel time, and the most a record waits before it leaves. */
export const GLIDE_MS = 640;
export const GLIDE_SPREAD_MS = 200;
/** Sideways bend of a path at its middle, as a share of its length. */
const BEND = 0.06;

const DAMPING = 0.72, SETTLE = 6.5;              // e^-6.5: the spring is within 0.2 % of its place at t = 1
const NATURAL = SETTLE / DAMPING, SWING = NATURAL * Math.sqrt(1 - DAMPING * DAMPING);
const spring = (t: number) => 1 - Math.exp(-SETTLE * t) * (Math.cos(SWING * t) + (SETTLE / SWING) * Math.sin(SWING * t));
const END = spring(1);

/** 0 → 1 over t = 0 → 1: leaves at zero speed, about 4 % past at t ≈ 0.5, exactly 1 at t = 1. */
export function glideEase(t: number): number {
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  return spring(t) + (1 - END) * t;
}

/** Waits before each record leaves: nearest the middle of the new placement first, the farthest last. */
export function glideDelays(targets: readonly GlideAt[], spread = GLIDE_SPREAD_MS): number[] {
  if (!targets.length) return [];
  const middle = [0, 1, 2].map(axis => targets.reduce((sum, at) => sum + at[axis], 0) / targets.length);
  const reach = targets.map(at => Math.hypot(at[0] - middle[0], at[1] - middle[1], at[2] - middle[2]));
  // Measured from the nearest, so the first record always leaves at once (a ring of equal distances leaves together).
  const near = Math.min(...reach), far = Math.max(...reach);
  return reach.map(distance => far > near ? spread * ((distance - near) / (far - near)) : 0);
}

/** Point of a path at linear progress `linear` (0..1) with eased progress `eased`. */
export function glidePoint(from: GlideAt, to: GlideAt, linear: number, eased: number): GlideAt {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz);
  let x = from[0] + dx * eased, y = from[1] + dy * eased, z = from[2] + dz * eased;
  if (length > 0 && linear > 0 && linear < 1) {
    // Sideways in the plane the map is mostly read in: (−dy, dx) turned a quarter, kept in 3-D for a deep map.
    const flat = Math.hypot(dx, dy), bend = BEND * length * Math.sin(Math.PI * linear);
    if (flat > 1e-6) { x += (-dy / flat) * bend; y += (dx / flat) * bend; }
    else z += bend;
  }
  return [x, y, z];
}

/** Starts a glide of `moves` on `clock` (the window the map is drawn in). */
export function glidePlacement<T>(moves: readonly GlideMove<T>[], clock: GlideClock, step: GlideStep<T>,
  duration = GLIDE_MS, spread = GLIDE_SPREAD_MS): Glide {
  const delays = glideDelays(moves.map(move => move.to), spread);
  const total = duration + Math.max(0, ...delays);
  const start = clock.now();
  let frame = 0, running = true;
  const tick = () => {
    if (!running) return;
    const elapsed = clock.now() - start;
    moves.forEach((move, index) => {
      const linear = Math.min(1, Math.max(0, (elapsed - delays[index]) / duration));
      step.place(move.node, linear >= 1 ? move.to : glidePoint(move.from, move.to, linear, glideEase(linear)));
    });
    step.frame();
    if (elapsed >= total) { running = false; step.done(); return; }
    frame = clock.requestAnimationFrame(tick);
  };
  frame = clock.requestAnimationFrame(tick);
  return {
    stop() { if (!running) return; running = false; clock.cancelAnimationFrame(frame); },
    get running() { return running; },
  };
}

/** The operator asked the system for less motion: places change in one frame. */
export function glideWanted(view: { matchMedia?: (query: string) => { matches: boolean }; document?: { hidden?: boolean } }): boolean {
  if (view.document?.hidden) return false;
  try { return !view.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return true; }
}
