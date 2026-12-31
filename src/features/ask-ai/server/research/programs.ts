import crypto from 'node:crypto';
import { researchProgramResult, type ResearchProgram, type ResearchProgramResult } from '../../../../shared/researchProgram';

/** Time to start the frame and send the result back, over the program's own. */
const ROOM_MS = 12_000;

/** Programs of running answers. The open window that asked fetches its program once, runs it in the locked frame and sends
 * the result; the server itself never runs a model's code. */
export class ResearchPrograms {
  private readonly jobs = new Map<string, { program: ResearchProgram; taken: boolean; finish(result?: ResearchProgramResult, reason?: string): void }>();
  /** The window that asked takes the program within `takeMs`, or there is no window to run it. */
  constructor(private readonly takeMs = 15_000) {}
  run(input: Omit<ResearchProgram, 'id'>, signal: AbortSignal, emit: (program: { id: string; purpose: string }) => void): Promise<ResearchProgramResult> {
    if (signal.aborted) return Promise.reject(new Error('This answer ended.'));
    const program: ResearchProgram = { ...input, id: crypto.randomUUID() };
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>, done = false;
      const abort = () => finish(undefined, 'This answer ended.');
      const finish = (result?: ResearchProgramResult, reason = 'The program did not answer.') => {
        if (done) return; done = true; clearTimeout(timer); signal.removeEventListener('abort', abort); this.jobs.delete(program.id);
        if (result) resolve(result); else reject(new Error(reason));
      };
      timer = setTimeout(() => {
        if (!this.jobs.get(program.id)?.taken) return finish(undefined, 'No window of the app could run the program. Say what was not calculated.');
        timer = setTimeout(() => finish(undefined, 'The program did not answer in its time.'), program.seconds * 1000 + ROOM_MS);
      }, this.takeMs);
      signal.addEventListener('abort', abort, { once: true });
      this.jobs.set(program.id, { program, taken: false, finish });
      try { emit({ id: program.id, purpose: program.purpose }); } catch { finish(); }
    });
  }
  take(id: string): ResearchProgram {
    const job = this.jobs.get(id); if (!job || job.taken) throw new Error('This program ended or was already taken.');
    job.taken = true; return job.program;
  }
  finish(id: string, raw: unknown) {
    const job = this.jobs.get(id); if (!job?.taken) throw new Error('This program ended.');
    job.finish(researchProgramResult.parse(raw));
  }
}
