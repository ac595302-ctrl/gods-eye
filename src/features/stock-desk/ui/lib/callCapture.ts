import { DICTATION_RATE } from '../../../../shared/dictation';

/** Continuous audio for the earnings call room: the operator's chosen input (a microphone, a loopback device, or in the
 * desktop app this computer's own sound), resampled to 16 kHz by the app's dictation worklet and handed
 * over in passages for local transcription. Nothing is recorded to disk or sent anywhere by this class. Speech
 * processing (echo cancellation, noise suppression) is off so played-back audio is not removed. */
export const PASSAGE_SECONDS = 20;
/** The input id for this computer's own sound (the desktop app shares it after the operator allows it). */
export const COMPUTER_SOUND = 'computer-sound';
/** Whether this computer's sound can be offered: the desktop app (its dictation bridge marks it) with screen-share capture. */
export const computerSoundAvailable = () => typeof window !== 'undefined' && Boolean(window.desktopDictation) && Boolean(navigator.mediaDevices?.getDisplayMedia);

/** This computer's sound: a screen share is required by the platform, so its picture is stopped at once and only the
 * sound is kept. Fails clearly when the share arrives without sound. */
async function computerSound(): Promise<MediaStream> {
  if (!computerSoundAvailable()) throw Error("Capturing this computer's sound needs the God's Eye desktop app.");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as MediaTrackConstraints,
    systemAudio: 'include' } as DisplayMediaStreamOptions);
  for (const track of stream.getVideoTracks()) { track.stop(); stream.removeTrack(track); }
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((track) => track.stop());
    throw Error("The share arrived without sound. Allow God's Eye in your system's privacy settings for screen and audio recording, restart the app, then try again; or choose a loopback input.");
  }
  return stream;
}
export class CallCapture {
  private stream?: MediaStream;
  private context?: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private node?: AudioWorkletNode;
  private sink?: GainNode;
  private buffer: Int16Array[] = [];
  private count = 0;
  private started = 0;
  private emitted = 0;
  private disposed = false;
  level = 0;
  constructor(private onPassage: (pcm: Int16Array, start: number, end: number) => void) {}

  async start(deviceId?: string) {
    const stream = deviceId === COMPUTER_SOUND ? await computerSound()
      : await navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    if (this.disposed) { stream.getTracks().forEach((track) => track.stop()); return; }
    this.stream = stream;
    const context = this.context = new AudioContext();
    await context.audioWorklet.addModule('/dictation-worklet.js');
    if (this.disposed) return;
    this.source = context.createMediaStreamSource(stream);
    const node = this.node = new AudioWorkletNode(context, 'gods-eye-dictation');
    this.started = performance.now();
    node.port.onmessage = ({ data }) => {
      if (this.disposed || !(data?.samples instanceof Int16Array)) return;
      this.buffer.push(data.samples); this.count += data.samples.length;
      this.level = Number.isFinite(data.level) ? Math.max(0, Math.min(1, data.level)) : 0;
      if (this.count >= DICTATION_RATE * PASSAGE_SECONDS) this.emit();
    };
    // The graph stays alive without playing the input back into the speakers.
    this.sink = context.createGain(); this.sink.gain.value = 0;
    this.source.connect(node); node.connect(this.sink); this.sink.connect(context.destination);
    await context.resume();
  }
  /** Seconds since capture started. */
  elapsed() { return this.started ? (performance.now() - this.started) / 1000 : 0; }
  private emit() {
    if (!this.count) return;
    const pcm = new Int16Array(this.count);
    let offset = 0;
    for (const chunk of this.buffer) { pcm.set(chunk, offset); offset += chunk.length; }
    this.buffer = []; this.count = 0;
    const start = this.emitted, end = start + pcm.length / DICTATION_RATE;
    this.emitted = end;
    this.onPassage(pcm, start, end);
  }
  /** Hands over what is buffered, then releases the input. */
  stop() { if (!this.disposed) this.emit(); this.dispose(); }
  dispose() {
    this.disposed = true;
    this.stream?.getTracks().forEach((track) => track.stop()); this.stream = undefined;
    this.source?.disconnect(); this.node?.disconnect(); this.sink?.disconnect();
    if (this.node) { this.node.port.onmessage = null; this.node.port.close(); }
    this.node = undefined; this.source = undefined; this.sink = undefined;
    void this.context?.close().catch(() => {}); this.context = undefined;
    this.buffer = []; this.count = 0; this.level = 0;
  }
}

/** Audio inputs the operator can choose (names appear once the app has microphone permission). */
export async function audioInputs() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput').map((device, index) => ({ id: device.deviceId, label: device.label || `Audio input ${index + 1}` }));
}
