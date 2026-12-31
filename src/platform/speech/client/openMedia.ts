import { SPEECH_SECONDS, speechWave } from '../shared/speech';
import { openSound } from './speechClient';

const FRAMES = 6, LONGEST_SIDE = 640;
const until = (target: HTMLMediaElement, event: string, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const done = (error?: Error) => { clearTimeout(timer); target.removeEventListener(event, ok); target.removeEventListener('error', bad); signal?.removeEventListener('abort', stop); if (error) reject(error); else resolve(); };
  const ok = () => done(), bad = () => done(Error('This video cannot be opened here.')), stop = () => done(new DOMException('Cancelled.', 'AbortError'));
  const timer = setTimeout(() => done(Error('This video did not open in time.')), 20_000);
  target.addEventListener(event, ok); target.addEventListener('error', bad); signal?.addEventListener('abort', stop);
});

/** Opens a recording or a video clip in the page when the server has no tool for it: its sound as a WAV file and, for a
 * video, six pictures at even distances. The original file still travels beside them. */
export async function openMedia(file: Blob, video: boolean, signal?: AbortSignal): Promise<{ sound: ArrayBuffer | null; frames: Blob[]; seconds: number }> {
  let sound: ArrayBuffer | null = null, seconds = 0;
  try { const opened = await openSound(await file.arrayBuffer()); sound = speechWave([opened.samples.subarray(0, 16_000 * SPEECH_SECONDS)]); seconds = opened.seconds; }
  catch (error) { if (!video || /at most/.test(error instanceof Error ? error.message : '')) throw error; }
  if (!video) return { sound, frames: [], seconds };
  signal?.throwIfAborted();
  const url = URL.createObjectURL(file), player = document.createElement('video'), frames: Blob[] = [];
  player.muted = true; player.preload = 'auto';
  try {
    const opened = until(player, 'loadeddata', signal); player.src = url; await opened;
    seconds = Number.isFinite(player.duration) ? player.duration : seconds;
    if (!seconds || seconds > SPEECH_SECONDS) throw Error('Choose a clip of at most 3 minutes.');
    const scale = Math.min(1, LONGEST_SIDE / Math.max(player.videoWidth, player.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(player.videoWidth * scale)); canvas.height = Math.max(1, Math.round(player.videoHeight * scale));
    const brush = canvas.getContext('2d')!;
    for (let index = 0; index < FRAMES; index += 1) {
      const at = index * seconds / FRAMES;
      if (Math.abs(player.currentTime - at) > .01) { const moved = until(player, 'seeked', signal); player.currentTime = at; await moved; }
      brush.drawImage(player, 0, 0, canvas.width, canvas.height);
      const picture = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', .85));
      if (picture) frames.push(picture);
    }
    if (!frames.length) throw Error('No pictures could be read from this video.');
    return { sound, frames, seconds };
  } finally { player.removeAttribute('src'); player.load(); URL.revokeObjectURL(url); }
}
