import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** A speech model of a few kilobytes with the same files, inputs and outputs as the real one, for tests: it "hears" what
 * the caller names. It proves the app's own path through the packaged runtime (loading, one encoder pass, the language
 * step, the writing step), not the quality of any transcript. Written by hand as ONNX protobuf: no download, no package. */
const utf8 = new TextEncoder();
const varint = (value: number) => { const out: number[] = []; let rest = BigInt(value); if (rest < 0n) rest += 1n << 64n; do { const low = Number(rest & 127n); rest >>= 7n; out.push(rest ? low | 128 : low); } while (rest); return out; };
const join = (parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
const int = (field: number, value: number) => [...varint(field << 3), ...varint(value)];
const block = (field: number, value: Uint8Array | string) => { const bytes = typeof value === 'string' ? utf8.encode(value) : value; return join([varint(field << 3 | 2), varint(bytes.length), bytes]); };
const FLOAT = 1, INT64 = 7, BOOL = 9;
const tensor = (name: string, dims: number[], values: number[]) => join([...dims.map((dim) => int(1, dim)), int(2, FLOAT), block(8, name), block(9, new Uint8Array(Float32Array.from(values).buffer))]);
const value = (name: string, type: number, dims: (number | string)[]) => join([block(1, name), block(2, block(1, join([int(1, type), block(2, join(dims.map((dim) => block(1, typeof dim === 'number' ? Uint8Array.from(int(1, dim)) : block(2, dim)))))])))]);
const attribute = (name: string, number: number | number[]) => join([block(1, name), ...(Array.isArray(number) ? [...number.map((item) => int(8, item)), int(20, 7)] : [int(3, number), int(20, 2)])]);
const node = (op: string, inputs: string[], outputs: string[], attributes: Uint8Array[] = []) => join([...inputs.map((name) => block(1, name)), ...outputs.map((name) => block(2, name)), block(4, op), ...attributes.map((item) => block(5, item))]);
const model = (nodes: Uint8Array[], constants: Uint8Array[], inputs: Uint8Array[], outputs: Uint8Array[]) => join([int(1, 8), block(7, join([...nodes.map((item) => block(1, item)), block(2, 'tiny'), ...constants.map((item) => block(5, item)), ...inputs.map((item) => block(11, item)), ...outputs.map((item) => block(12, item))])), block(8, join([block(1, ''), int(2, 13)]))]);

const SIZE = 40, END = 20, START = 21, EN = 22, DE = 23, TRANSLATE = 24, WRITE = 25, LM = 26, PREVIOUS = 27, SILENT = 28, PLAIN = 29;
/** Tokens that open a piece in the order the real model uses. */
const special: Record<string, number> = { '<|endoftext|>': END, '<|startoftranscript|>': START, '<|en|>': EN, '<|de|>': DE, '<|translate|>': TRANSLATE, '<|transcribe|>': WRITE, '<|startoflm|>': LM, '<|startofprev|>': PREVIOUS, '<|nospeech|>': SILENT, '<|notimestamps|>': PLAIN };

export async function writeTinySpeechModel(directory: string, heard: { words: string[]; language: 'de' | 'en'; silence?: boolean }) {
  const next = (from: number, to: number, score = 12) => { table[from * SIZE + to] = score; };
  const table = new Array<number>(SIZE * SIZE).fill(0);
  next(START, heard.language === 'de' ? DE : EN, heard.silence ? 6 : 12);
  if (heard.silence) next(START, SILENT, 14);
  next(PLAIN, 0);
  heard.words.forEach((_word, index) => next(index, index + 1 < heard.words.length ? index + 1 : END));
  const cache = ['decoder.key', 'decoder.value', 'encoder.key', 'encoder.value'];
  const encoder = model(
    [node('ReduceMean', ['input_features'], ['mean'], [attribute('axes', [1, 2]), attribute('keepdims', 1)]), node('Concat', ['mean', 'mean'], ['last_hidden_state'], [attribute('axis', 2)])],
    [], [value('input_features', FLOAT, [1, 80, 3000])], [value('last_hidden_state', FLOAT, [1, 1, 2])]);
  const decoder = model(
    [
      node('Gather', ['table', 'input_ids'], ['scores'], [attribute('axis', 0)]),
      node('ReduceMean', ['encoder_hidden_states'], ['sound'], [attribute('axes', [1, 2]), attribute('keepdims', 1)]),
      node('Mul', ['sound', 'zero'], ['nothing']), node('Add', ['scores', 'nothing'], ['logits']),
      ...cache.map((name) => node('Concat', [`past_key_values.0.${name}`, 'step'], [`present.0.${name}`], [attribute('axis', 2)])),
    ],
    [tensor('table', [SIZE, SIZE], table), tensor('zero', [1, 1, 1], [0]), tensor('step', [1, 1, 1, 2], [0, 0])],
    [value('input_ids', INT64, ['batch', 'length']), value('encoder_hidden_states', FLOAT, ['batch', 'sound_length', 2]), ...cache.map((name) => value(`past_key_values.0.${name}`, FLOAT, ['batch', 1, `past_${name}`, 2])), value('use_cache_branch', BOOL, [1])],
    [value('logits', FLOAT, ['batch', 'length', SIZE]), ...cache.map((name) => value(`present.0.${name}`, FLOAT, ['batch', 1, `present_${name}`, 2]))]);
  const vocab: Record<string, number> = {};
  for (let id = 0; id < 20; id += 1) vocab[heard.words[id] === undefined ? `unused${id}` : `Ġ${heard.words[id]}`] = id;
  const added = Object.entries(special).map(([content, id]) => ({ id, content, single_word: false, lstrip: false, rstrip: false, normalized: false, special: true }));
  const files: Record<string, unknown> = {
    'config.json': { architectures: ['WhisperForConditionalGeneration'], model_type: 'whisper', is_encoder_decoder: true, d_model: 2, encoder_layers: 1, decoder_layers: 1, encoder_attention_heads: 1, decoder_attention_heads: 1, num_mel_bins: 80, vocab_size: SIZE, max_source_positions: 1500, max_target_positions: 448, decoder_start_token_id: START, eos_token_id: END, bos_token_id: END, pad_token_id: END },
    'generation_config.json': { decoder_start_token_id: START, eos_token_id: END, bos_token_id: END, pad_token_id: END, is_multilingual: true, lang_to_id: { '<|en|>': EN, '<|de|>': DE }, task_to_id: { transcribe: WRITE, translate: TRANSLATE }, no_timestamps_token_id: PLAIN, begin_suppress_tokens: [END], max_length: 448, max_initial_timestamp_index: 50, return_timestamps: false },
    'preprocessor_config.json': { chunk_length: 30, feature_extractor_type: 'WhisperFeatureExtractor', feature_size: 80, hop_length: 160, n_fft: 400, n_samples: 480000, nb_max_frames: 3000, padding_side: 'right', padding_value: 0, return_attention_mask: false, sampling_rate: 16000 },
    'tokenizer_config.json': { tokenizer_class: 'WhisperTokenizer', eos_token: '<|endoftext|>', bos_token: '<|endoftext|>', pad_token: '<|endoftext|>', unk_token: '<|endoftext|>', add_prefix_space: false, clean_up_tokenization_spaces: true, model_max_length: 1024, added_tokens_decoder: {} },
    'tokenizer.json': { version: '1.0', truncation: null, padding: null, added_tokens: added, normalizer: null, pre_tokenizer: { type: 'ByteLevel', add_prefix_space: false, trim_offsets: true, use_regex: true }, post_processor: null, decoder: { type: 'ByteLevel', add_prefix_space: true, trim_offsets: true, use_regex: true }, model: { type: 'BPE', dropout: null, unk_token: null, continuing_subword_prefix: '', end_of_word_suffix: '', fuse_unk: false, vocab: { ...vocab, ...special }, merges: [] } },
  };
  await mkdir(path.join(directory, 'onnx'), { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(directory, name), JSON.stringify(content));
  await writeFile(path.join(directory, 'onnx/encoder_model_quantized.onnx'), encoder);
  await writeFile(path.join(directory, 'onnx/decoder_model_merged_quantized.onnx'), decoder);
}
