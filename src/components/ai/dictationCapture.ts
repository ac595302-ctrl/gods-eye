import { DICTATION_RATE, DICTATION_SECONDS, dictationWave } from '../../shared/dictation';

/** No worklet, audio context, permission request or allocation until start(). */
export class DictationCapture {
  private stream?: MediaStream;
  private context?: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private node?: AudioWorkletNode;
  private sink?: GainNode;
  private chunks: Int16Array[] = [];
  private count = 0;
  private disposed = false;
  private flushed?: () => void;
  private seconds = DICTATION_SECONDS;
  level = 0;

  private async openGraph(onLimit: () => void, preferredRate: boolean) {
    // Let Web Audio resample the input to the model's rate. The worklet also supports the device's default rate.
    let context: AudioContext;
    try { context = preferredRate ? new AudioContext({ sampleRate: DICTATION_RATE }) : new AudioContext(); }
    catch (error) {
      if (!preferredRate || (error as Error)?.name !== 'NotSupportedError') throw error;
      context = new AudioContext();
    }
    this.context = context;
    await context.audioWorklet.addModule('/dictation-worklet.js');
    if (this.disposed) return;
    const node = this.node = new AudioWorkletNode(context, 'gods-eye-dictation');
    node.port.onmessage = ({ data }) => {
      if (this.disposed || this.node !== node || !this.source) return;
      if (data.flushed) { this.flushed?.(); return; }
      if (!(data.samples instanceof Int16Array)) return;
      const available = DICTATION_RATE * this.seconds - this.count;
      if (available <= 0) return;
      const chunk = data.samples.length > available ? data.samples.slice(0, available) : data.samples;
      this.chunks.push(chunk); this.count += chunk.length; this.level = Number.isFinite(data.level) ? Math.max(0, Math.min(1, data.level)) : 0;
      if (this.count === DICTATION_RATE * this.seconds) onLimit();
    };
    // Keep the graph alive without playing microphone audio back into speakers.
    this.sink = context.createGain(); this.sink.gain.value = 0;
    node.connect(this.sink); this.sink.connect(context.destination);
  }

  async start(onLimit: () => void, seconds = DICTATION_SECONDS) {
    if (this.disposed) return;
    this.seconds = seconds;
    try {
      // Load the worklet and connect its muted graph before opening the input to avoid losing early samples.
      await this.openGraph(onLimit, true);
      if (this.disposed) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
      if (this.disposed) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      try { this.source = this.context!.createMediaStreamSource(stream); }
      catch (error) {
        // Some browsers accept a custom context rate but cannot attach a stream at a different device rate.
        if (this.context!.sampleRate !== DICTATION_RATE || (error as Error)?.name !== 'NotSupportedError') throw error;
        await this.closeGraph();
        if (this.disposed) return;
        await this.openGraph(onLimit, false);
        if (this.disposed) return;
        this.source = this.context!.createMediaStreamSource(stream);
      }
      this.source.connect(this.node!);
      // Resume after permission so browsers that permit autoplay while capturing can start the graph.
      await this.context!.resume();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  async finish() {
    if (this.disposed) throw Error('Dictation cancelled.');
    if (this.node) await new Promise<void>(resolve => {
      const timer = setTimeout(() => { this.flushed = undefined; resolve(); }, 250);
      this.flushed = () => { clearTimeout(timer); this.flushed = undefined; resolve(); };
      this.node!.port.postMessage('flush');
    });
    if (this.disposed) throw Error('Dictation cancelled.');
    try { return dictationWave(this.chunks, this.seconds); } finally { this.dispose(); }
  }

  private closeGraph() {
    this.source?.disconnect(); this.node?.disconnect(); this.sink?.disconnect();
    if (this.node) { this.node.port.onmessage = null; this.node.port.close(); }
    this.node = undefined; this.source = undefined; this.sink = undefined;
    const context = this.context; this.context = undefined;
    return context?.close().catch(() => {});
  }

  dispose() {
    this.disposed = true;
    this.stream?.getTracks().forEach(track => track.stop()); this.stream = undefined;
    void this.closeGraph();
    this.chunks = []; this.count = 0; this.level = 0;
    this.flushed?.(); this.flushed = undefined;
  }
}
