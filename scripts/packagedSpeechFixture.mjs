// Chromium starts its fake microphone when the device opens, before the app can display Listening. Leave time for
// startup and audio processing to settle, as a person would wait for Listening, without changing the actual speech.
export const MICROPHONE_PREROLL_SECONDS = 3;

/** The microphone fixture contains the exact route sample once, with time to open the capture graph. */
export function withMicrophonePreroll(wave) {
  const input = Buffer.alloc(wave.length + MICROPHONE_PREROLL_SECONDS * 32000);
  wave.copy(input, 0, 0, 44);
  wave.copy(input, 44 + MICROPHONE_PREROLL_SECONDS * 32000, 44);
  input.writeUInt32LE(input.length - 8, 4);
  input.writeUInt32LE(input.length - 44, 40);
  return input;
}
/** Aggregate capture evidence only; no raw microphone data is written to the receipt. A quiet frame uses the same
 * threshold as the speech service (20 ms RMS of 65). */
export function pcmReceipt(wave) {
  if (!wave || wave.length <= 44 || wave.toString('ascii', 0, 4) !== 'RIFF' || wave.readUInt32LE(24) !== 16000) throw Error('The microphone did not send 16 kHz PCM.');
  const seconds = (wave.length - 44) / 32000;
  let first = null, last = null, peak = 0;
  for (let start = 44; start < wave.length; start += 640) {
    const end = Math.min(wave.length, start + 640);
    let sum = 0;
    for (let at = start; at < end; at += 2) {
      const sample = wave.readInt16LE(at);
      sum += sample * sample; peak = Math.max(peak, Math.abs(sample));
    }
    if (Math.sqrt(sum / ((end - start) / 2)) >= 65) {
      first ??= (start - 44) / 32000; last = (end - 44) / 32000;
    }
  }
  return { seconds, firstSoundSeconds: first, lastSoundSeconds: last, peak };
}
