import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface SpeechPieceResult { text: string; language: string; /** The model's own estimate that nobody speaks. */ silence: number; confidence: number }

/** The packaged server finds its packages through a folder of its own, so the module is loaded by its file address. */
export function speechRuntimeModulePath() {
  const root = process.env.GODS_EYE_NODE_MODULES_DIR;
  return createRequire(path.join(root ? path.dirname(root) : process.cwd(), 'package.json')).resolve('@huggingface/transformers');
}

/** log of the share of one entry in a row of model scores, without a copy of the row. */
function logShare(row: Float32Array, at: number) {
  let top = -Infinity;
  for (let index = 0; index < row.length; index += 1) if (row[index] > top) top = row[index];
  let sum = 0;
  for (let index = 0; index < row.length; index += 1) sum += Math.exp(row[index] - top);
  return row[at] - top - Math.log(sum);
}

/** Runs only inside the speech worker. One pass over the sound serves three questions: is anybody speaking, in which
 * language, and what do they say. The library writes English when no language is named, so the language is read here from
 * the model's first step. */
export function createSpeechRuntime(options: { directory: string; dtype: string; threads: number }) {
  let loading: Promise<{ library: any; model: any; processor: any; tokenizer: any; config: any }> | undefined;
  const load = () => loading ??= (async () => {
    const library = await import(pathToFileURL(speechRuntimeModulePath()).href);
    library.env.allowLocalModels = true; library.env.allowRemoteModels = false;
    const local = { local_files_only: true };
    const [processor, tokenizer] = [await library.WhisperFeatureExtractor.from_pretrained(options.directory, local), await library.AutoTokenizer.from_pretrained(options.directory, local)];
    const model = await library.WhisperForConditionalGeneration.from_pretrained(options.directory, {
      ...local, device: 'cpu', dtype: options.dtype, session_options: { intraOpNumThreads: options.threads, interOpNumThreads: 1 },
    });
    // The sound is read once: generate() takes the encoder's result instead of computing it again.
    model.forward_params = [...model.forward_params, 'encoder_outputs'];
    return { library, model, processor, tokenizer, config: model.generation_config };
  })().catch((error) => { loading = undefined; throw error; });

  return {
    load: () => load().then(() => undefined),
    async write(samples: Int16Array, language: string): Promise<SpeechPieceResult> {
      const { library, model, processor, tokenizer, config } = await load();
      const sound = new Float32Array(samples.length);
      for (let at = 0; at < samples.length; at += 1) sound[at] = samples[at] / 32768;
      const held: any[] = [];
      try {
        const { input_features } = await processor(sound); held.push(input_features);
        const encoder_outputs = await model._encode_input('model', { input_features }, 'last_hidden_state'); held.push(encoder_outputs);
        const startToken = Number(config.decoder_start_token_id), ids = config.lang_to_id as Record<string, number>;
        const first = await model({ encoder_outputs, decoder_input_ids: new library.Tensor('int64', [BigInt(startToken)], [1, 1]) });
        held.push(...Object.values(first));
        const row = first.logits.data as Float32Array;
        const silent = tokenizer.convert_tokens_to_ids?.(['<|nospeech|>', '<|nocaptions|>'])?.find((id: number) => Number.isInteger(id) && id > startToken) ?? Number(config.no_timestamps_token_id) - 1;
        const silence = Math.exp(logShare(row, silent));
        let spoken = language !== 'auto' && ids[`<|${language}|>`] !== undefined ? language : '';
        if (!spoken) {
          let best = -Infinity;
          for (const [token, id] of Object.entries(ids)) if (row[id] > best) { best = row[id]; spoken = token.slice(2, -2); }
        }
        // How sure the model is of each word it writes: a low mean marks invented text.
        let steps = 0, total = 0;
        const watch = new library.LogitsProcessorList();
        watch.push((_ids: unknown, logits: any) => {
          const scores = logits.data as Float32Array;
          let best = 0;
          for (let at = 1; at < scores.length; at += 1) if (scores[at] > scores[best]) best = at;
          total += logShare(scores, best); steps += 1;
          return logits;
        });
        // A piece holds at most about 220 tokens of speech; a loop of repeated words ends there too.
        const output = await model.generate({ input_features, encoder_outputs, language: spoken, task: 'transcribe', logits_processor: watch, max_new_tokens: 220, no_repeat_ngram_size: 8 });
        held.push(output);
        return { text: String(tokenizer.batch_decode(output, { skip_special_tokens: true })[0] || '').trim(), language: spoken, silence, confidence: steps ? total / steps : 0 };
      } finally {
        for (const tensor of new Set(held)) if (typeof tensor?.dispose === 'function') { try { await tensor.dispose(); } catch { /* the process ends when idle */ } }
      }
    },
  };
}
