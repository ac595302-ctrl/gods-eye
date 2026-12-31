// Created only on an explicit mic click. No network, persisted recordings or idle work.
class DictationCapture extends AudioWorkletProcessor {
  constructor() {
    super(); this.phase = 0; this.sum = 0; this.count = 0;
    this.samples = new Int16Array(1600); this.offset = 0; this.peak = 0;
    this.port.onmessage = ({ data }) => { if (data === 'flush') this.flush(); };
  }
  flush() {
    if (this.offset) {
      const chunk = this.samples.slice(0, this.offset);
      this.port.postMessage({ samples: chunk, level: this.peak }, [chunk.buffer]);
      this.offset = 0; this.peak = 0;
    }
    this.port.postMessage({ flushed: true });
  }
  process(inputs) {
    const input = inputs[0]?.[0]; if (!input) return true;
    for (const value of input) {
      this.sum += value; this.count++; this.phase += 16000;
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        const sample = Math.max(-1, Math.min(1, this.sum / this.count));
        this.samples[this.offset++] = Math.round(sample * (sample < 0 ? 32768 : 32767));
        this.peak = Math.max(this.peak, Math.abs(sample)); this.sum = 0; this.count = 0;
        if (this.offset === this.samples.length) {
          const chunk = this.samples; this.port.postMessage({ samples: chunk, level: this.peak }, [chunk.buffer]);
          this.samples = new Int16Array(1600); this.offset = 0; this.peak = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('gods-eye-dictation', DictationCapture);
