import crypto from 'node:crypto';
import type { ResearchQuestion, ResearchQuestionAnswers } from '../../../../shared/externalResearch';
import { researchAnswersSchema, researchQuestionsSchema } from '../../../../shared/researchQuestions';
export { researchQuestionsSchema } from '../../../../shared/researchQuestions';

/** In-memory, single-use questions bound to the active native turn and operator session. */
export class ResearchQuestions {
  private pending = new Map<string, { ids: string[]; finish(value?: ResearchQuestionAnswers): void }>();
  async ask(raw: ResearchQuestion['questions'], signal: AbortSignal, emit: (question: ResearchQuestion) => void): Promise<ResearchQuestionAnswers> {
    if (signal.aborted || this.pending.size >= 1) throw new Error('A question is already pending or this turn ended.');
    const question: ResearchQuestion = { id: crypto.randomUUID(), questions: researchQuestionsSchema.parse(raw) };
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (value?: ResearchQuestionAnswers) => { if (done) return; done = true; clearTimeout(timer); signal.removeEventListener('abort', abort); this.pending.delete(question.id); if (value) resolve(value); else reject(new Error('Native question cancelled or expired.')); };
      const abort = () => finish(), timer = setTimeout(abort, 80_000);
      this.pending.set(question.id, { ids: question.questions.map(item => item.id), finish });
      signal.addEventListener('abort', abort, { once: true });
      try { if (signal.aborted) abort(); else emit(question); } catch { finish(); }
    });
  }
  answer(id: string, raw: unknown) {
    const pending = this.pending.get(id); if (!pending) throw new Error('Question expired, was cancelled, or was already answered.');
    const answers = researchAnswersSchema.parse(raw);
    if (Object.keys(answers).length !== pending.ids.length || pending.ids.some(key => !Object.hasOwn(answers, key))) throw new Error('Answer each question exactly once.');
    pending.finish(answers);
  }
}
