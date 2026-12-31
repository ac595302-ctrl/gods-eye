import type { Page } from '@playwright/test';
import type { SpeechState } from '../../../src/platform/speech/shared/speech';

/** Stands in for the app's speech routes: the same answers, no download and no model. `step` moves a running download. */
export async function fakeSpeech(page: Page, from: Partial<SpeechState> = {}) {
  const state: SpeechState = { model: 'missing', received: 0, total: 79_664_191, language: 'auto', decoder: false, ...from };
  const calls: string[] = [], waves: Buffer[] = [];
  const speech = { state, calls, waves, words: 'What does the port report say?' as string | (() => string), fault: null as null | { status: number; error: string; problem?: string }, hold: null as null | Promise<void> };
  await page.route('**/api/speech/**', async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/speech/', '');
    calls.push(`${request.method()} ${path}${new URL(request.url()).search}`);
    if (path === 'text') {
      if (speech.hold) await speech.hold;
      if (state.model !== 'ready') return route.fulfill({ status: 409, json: { error: 'Writing speech needs a model on this computer.', problem: 'speech-model-needed' } });
      if (speech.fault) { const { status, ...json } = speech.fault; return route.fulfill({ status, json }); }
      waves.push(request.postDataBuffer()!);
      return route.fulfill({ json: { text: typeof speech.words === 'function' ? speech.words() : speech.words, provider: 'Speech model on this computer', language: 'en' } });
    }
    if (request.method() === 'POST' && path === 'model') { state.model = 'downloading'; delete state.problem; }
    if (path === 'model/stop') state.model = 'missing';
    if (request.method() === 'DELETE') { state.model = 'missing'; state.received = 0; }
    if (request.method() === 'PUT') state.language = request.postDataJSON().language;
    return route.fulfill({ json: state });
  });
  return speech;
}
