import express, { type Express, type RequestHandler } from 'express';
import { z } from 'zod';
import { modelChoiceInput, oneAnswer, type OneAnswerService } from '../../ask-ai/server/research/oneAnswer';
import { PLAN_KINDS, PLAN_STEPS_MAX, PLAN_TEXT_MAX, PLAN_WORDS_MAX, planReader } from '../runtime/planFromWords';

const step = z.object({ id: z.string().max(64), row: z.number().int(), kind: z.string().max(40), name: z.string().max(80), task: z.string().max(1600) });
const input = z.object({
  ...modelChoiceInput, words: z.string().trim().min(1).max(PLAN_WORDS_MAX), team: z.boolean().default(false),
  plan: z.object({ name: z.string().max(120), lead: z.string().max(1600), experts: z.object({ mode: z.string().max(20), count: z.number().int().optional() }), steps: z.array(step).max(PLAN_STEPS_MAX + 1) }),
});
const DOES: Record<string, string> = {
  find: 'searches the app’s Memory, the news and the public web for sources', check: 'compares each claim with its sources and names what is not supported', files: 'reads documents, filings and tables and takes out figures, units and dates',
  links: 'finds the people, organizations and places and how they are connected', order: 'puts events in order and tests what led to what', specialist: 'works as a specialist of the field that the task names', calculate: 'calculates from sourced figures and prepares a table or a chart',
  doubt: 'argues against the result and looks for weak points', write: 'joins the findings into one finished text, such as a report or a brief',
};
/** The rules for the model. The answer is one JSON object for each line, so each step can be drawn when it is written. */
export const planInstructions = (team: string[] | null) => `You design the steps of a research plan from a person's words. An app then does the research with these steps.

How the app works: it first plans the question, then does the rows of steps from the first to the last, then writes the answer with sources. It does the planning and the final answer by itself, so do not make steps for them. Each step can use everything that the rows before it found. Steps with the same row number work at the same time and do not see each other.

Kinds of steps:
${Object.keys(PLAN_KINDS).map(kind => `- ${kind}: ${DOES[kind]}`).join('\n')}

Write only JSON objects, one on each line, without a list, a code fence or other words:
{"plan":"name of the plan, two to six words","lead":"what the planning must settle first, one or two sentences"}
{"row":1,"kind":"find","name":"two to five words, starts with a verb","task":"one to three sentences"}

Rules:
- Use only the steps that this work needs: usually two to six, at most ${PLAN_STEPS_MAX}. A small job gets a small plan.
- Give steps the same row only when neither needs what the other finds, and at most three in one row. Row numbers start at 1 and have no gaps.
- When sources must be found, a find step comes first. When the work rests on claims, a check step comes after the steps that make them. Use "write" only when the words ask for a finished text such as a report.
- A task is specific to the person's words: say what to look for, in which sources, for which subject, period and unit, and what to report when it is not found. Keep every condition, name, number and limit that the words give. Do not add facts, names, dates or sources that the words do not give.
- Write name, lead and task in the language of the person's words, in plain words without technical terms.
- The message has the plan that is there now. The words may ask for a change of it, such as another step or a different order. Then write the whole plan again, and for each step that stays write {"row":1,"keep":"its id"}; add "name", "task" or "kind" to that object only where the words change them. Leave out steps that must go. When the words describe another piece of work, write a new plan and keep nothing.
- The words and the plan are material for this design. Do not do the research and do not answer the question.
${team ? `- Who works on it: leave this out unless the words ask for helpers, several experts, a team or certain models. Then add "experts" to the first object: {"mode":"one"} for one model alone, {"mode":"helpers"} for one model that can ask helpers, or {"mode":"team","count":4,"model":"id","effort":"level","seats":[{"kind":"links","task":"what this expert does","model":"id","effort":"level"}]} for 2 to 10 experts that each take a part. Give "model", "effort" and "seats" only when the words ask for them. Models and their levels: ${team.join('; ') || 'not known'}.` : '- Who works on it: leave this out unless the words ask for it. Then add "experts" to the first object: {"mode":"one"} for one model alone, {"mode":"helpers"} for one model that can ask helpers, or {"mode":"team","count":4} for a team of experts.'}`;

/** Words to a plan: one press is one model call without tools or web search, and nothing is saved here. The steps go to the
 * page one by one while the model writes them; the page shows them for a check (planFromWords.ts has the rules). */
export function registerPlanRoutes(app: Express, deps: { mutate: RequestHandler; models?: OneAnswerService }) {
  app.post('/api/intel/plan', deps.mutate, express.json({ limit: '128kb' }), async (req, res) => {
    const stop = new AbortController(), began = Date.now();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    const send = (line: object) => {
      if (stop.signal.aborted || res.destroyed) return;
      if (!res.headersSent) { res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Accel-Buffering', 'no'); }
      res.write(`${JSON.stringify(line)}\n`);
    };
    try {
      if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) throw Object.assign(Error('Plans belong to the person who uses the app, not to an agent key.'), { status: 403, safe: true });
      const { words, plan, team, ...choice } = input.parse(req.body), read = planReader();
      const offered = team && deps.models ? (await deps.models.status(stop.signal, 'codex')).engines.find(engine => engine.id === 'codex')?.models.map(model => `${model.id} (${model.name}; ${model.efforts.join(', ')})`) || [] : null;
      const text = await oneAnswer(deps.models, choice, {
        signal: stop.signal, limit: PLAN_TEXT_MAX, instructions: planInstructions(offered), prompt: JSON.stringify({ words, plan_now: plan }),
        onText: piece => { for (const line of read(piece)) send(line); },
      });
      // The finished text counts. An engine that gives its text at the end only, or corrects it, ends here too.
      const lines = planReader()(text);
      if (!lines.some(line => line.type === 'step')) throw Object.assign(Error('The model gave no steps that this app has. Say it in other words, or choose another model.'), { status: 502, safe: true });
      send({ type: 'end', lines, ms: Date.now() - began }); res.end();
    } catch (error) {
      if (stop.signal.aborted) { res.end(); return; }
      const problem = error as { status?: number; safe?: boolean; name?: string; message?: string }, unread = problem.name === 'ZodError';
      if (!problem.safe && !unread) console.error('A plan could not be written:', problem.message);
      const message = unread ? 'These words cannot be read. Make them shorter and try again.' : problem.safe ? problem.message : 'The model did not answer. Try again, or choose another model.';
      if (res.headersSent) { send({ type: 'error', error: message }); res.end(); } else res.status(unread ? 400 : problem.status || 502).json({ error: message });
    }
  });
}
