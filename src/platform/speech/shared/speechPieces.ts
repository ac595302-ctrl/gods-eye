import { SPEECH_RATE } from './speech';

/** The model hears at most 30 seconds at a time. */
export const PIECE_SECONDS = 29;
const FRAME = SPEECH_RATE / 50; // 20 ms
/** Sound below this level (about -54 dB of full scale) is a silent room; speech, also quiet speech, is above it. */
const SILENT = 65;

/** Cuts a recording into pieces, at the quietest place in the last part of each piece (`tail`, a share of it) so that no
 * word is cut, and leaves silent stretches out: a silent piece costs the model as much as a spoken one and only invites
 * invented words. Positions are sample numbers. */
export function speechPieces(samples: Int16Array, maxSeconds = PIECE_SECONDS, tail = .5): { start: number; end: number }[] {
  const frames = Math.ceil(samples.length / FRAME), level = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const from = frame * FRAME, to = Math.min(samples.length, from + FRAME);
    let sum = 0;
    for (let at = from; at < to; at += 1) sum += samples[at] * samples[at];
    level[frame] = Math.sqrt(sum / Math.max(1, to - from));
  }
  const spoken = (frame: number) => level[frame] >= SILENT;
  const longest = Math.floor(maxSeconds * 50), margin = 10, pieces: { start: number; end: number }[] = [];
  let at = 0;
  while (at < frames) {
    while (at < frames && !spoken(at)) at += 1;
    if (at >= frames) break;
    const start = Math.max(pieces.length ? pieces[pieces.length - 1].end / FRAME : 0, at - margin);
    let end = Math.min(frames, start + longest);
    if (end < frames) {
      // The quietest 200 ms in the last part of the piece.
      let best = end, quietest = Infinity, sum = 0;
      const from = start + Math.floor(longest * (1 - tail));
      for (let frame = from; frame < end; frame += 1) {
        sum += level[frame]; if (frame - from >= margin) sum -= level[frame - margin];
        if (frame - from >= margin - 1 && sum <= quietest) { quietest = sum; best = frame - margin / 2 + 1; }
      }
      end = best;
    }
    let last = end - 1;
    while (last > start && !spoken(last)) last -= 1;
    pieces.push({ start: Math.floor(start) * FRAME, end: Math.min(samples.length, Math.min(end, last + margin) * FRAME) });
    at = end;
  }
  return pieces.filter((piece) => piece.end - piece.start >= SPEECH_RATE / 10);
}
