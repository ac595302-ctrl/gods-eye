import { RESEARCH_PROGRAM_FRAME_URL } from '../../../shared/researchRuntimePaths';
import type { ResearchProgram, ResearchProgramResult } from '../../../shared/researchProgram';

/** Runs a model's program in a frame with an origin of its own: it cannot read this page, the app or the network. A program
 * that reaches its time limit is stopped, and what it had written until then is kept. */
export function runResearchProgram(program: Pick<ResearchProgram, 'code' | 'data' | 'seconds'>, signal: AbortSignal): Promise<ResearchProgramResult> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const frame = document.createElement('iframe'), channel = new MessageChannel(), port = channel.port1;
    frame.hidden = true; frame.title = 'Program of an answer'; frame.referrerPolicy = 'no-referrer'; frame.sandbox.add('allow-scripts');
    let output = '', startedAt = performance.now(), timer = window.setTimeout(() => end({ error: 'The program could not start.' }), 10_000);
    const close = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); window.removeEventListener('message', ready); port.onmessage = null; port.close(); frame.remove(); };
    const end = (result: Omit<ResearchProgramResult, 'output' | 'ms'>) => { close(); resolve({ output: output.trimEnd(), ms: Math.round(performance.now() - startedAt), ...result }); };
    const abort = () => { close(); reject(new DOMException('The program was stopped.', 'AbortError')); };
    const ready = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.data?.type !== 'program-frame-ready') return;
      window.removeEventListener('message', ready); clearTimeout(timer); startedAt = performance.now();
      timer = window.setTimeout(() => {
        port.postMessage('stop');
        // A frame that cannot answer any more (out of memory) is taken away with what came before.
        timer = window.setTimeout(() => end({ stopped: true }), 1500);
      }, program.seconds * 1000);
      frame.contentWindow!.postMessage({ type: 'program', code: program.code, data: program.data }, '*', [channel.port2]);
    };
    port.onmessage = ({ data }: MessageEvent<{ type: string; text?: string; error?: string }>) => {
      if (data.type === 'print') output += data.text ?? '';
      else if (data.type === 'done') end({});
      else if (data.type === 'stopped') end({ stopped: true });
      else if (data.type === 'failed') end({ error: data.error || 'The program failed.' });
    };
    signal.addEventListener('abort', abort, { once: true });
    window.addEventListener('message', ready);
    frame.src = RESEARCH_PROGRAM_FRAME_URL;
    document.body.append(frame);
  });
}
