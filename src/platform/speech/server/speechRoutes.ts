import { raw, type ErrorRequestHandler, type Express, type Request, type RequestHandler, type Response } from 'express';
import { SPEECH_WAVE_BYTES, speechSamples, type SpeechState } from '../shared/speech';
import { SpeechError, speechStatus, type SpeechService } from './speechService';

/** Speech on this computer. Reading the state loads nothing; only the button that names the size starts the download.
 * Only the operator at this computer may use it: an agent key starts no download, removes no model and hears no recording,
 * and it is refused before the recording is read. */
export function registerSpeechRoutes(app: Express, deps: { read: RequestHandler; mutate: RequestHandler; assertOperator(actor: unknown): void; service: SpeechService; decoder: () => Promise<boolean> }) {
  const { service } = deps;
  const operator: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Operator access required.' });
    try { deps.assertOperator(req); } catch { return void res.status(403).json({ error: 'Operator access required.' }); }
    next();
  };
  const read = [deps.read, operator], mutate = [deps.mutate, operator];
  const tooLong: ErrorRequestHandler = (error, _req, res, next) => error?.type === 'entity.too.large' ? void res.status(413).json({ error: 'This recording is longer than three minutes. Record a shorter one.' }) : next(error);
  const state = async (): Promise<SpeechState> => ({ ...service.state(), decoder: await deps.decoder() });
  const answer = (work: (req: Request) => unknown) => async (req: Request, res: Response) => {
    try { await work(req); res.json(await state()); }
    catch (error) { res.status(error instanceof SpeechError ? 400 : 500).json({ error: error instanceof Error ? error.message : 'Speech setup failed.' }); }
  };
  app.get('/api/speech/state', read, answer(() => undefined));
  app.post('/api/speech/model', mutate, answer(() => service.download()));
  app.post('/api/speech/model/stop', mutate, answer(() => service.stop()));
  app.delete('/api/speech/model', mutate, answer(() => service.remove()));
  app.put('/api/speech/language', mutate, answer((req) => service.setLanguage(String(req.body?.language || ''))));
  /** A recording of at most three minutes. The body is read, written down and forgotten: no file, no log, no model provider. */
  app.post('/api/speech/text', mutate, raw({ type: 'application/octet-stream', limit: SPEECH_WAVE_BYTES }), tooLong, async (req: Request, res: Response) => {
    const samples = Buffer.isBuffer(req.body) ? speechSamples(req.body) : null;
    if (!samples) return void res.status(400).json({ error: 'This recording cannot be read. Record it again.' });
    const owner = new AbortController();
    res.on('close', () => { if (!res.writableEnded) owner.abort(); });
    try {
      const heard = await service.write(samples, { signal: owner.signal, urgent: req.query.for !== 'recording' });
      if (!owner.signal.aborted) res.json(heard);
    } catch (error) {
      if (!owner.signal.aborted) res.status(speechStatus(error)).json({ error: error instanceof Error ? error.message : 'The speech could not be written.', ...(error instanceof SpeechError ? { problem: error.problem } : {}) });
    }
  });
}
