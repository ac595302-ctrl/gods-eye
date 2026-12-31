import { createSpeechRuntime } from './speechRuntime';

/** The speech model's own process: the server's thread stays free, and ending the process gives all its memory back. */
let runtime: ReturnType<typeof createSpeechRuntime> | undefined;
process.on('disconnect', () => process.exit(0));
process.on('message', async (message: { id: number; samples: string; language: string; options: Parameters<typeof createSpeechRuntime>[0] }) => {
  try {
    runtime ??= createSpeechRuntime(message.options);
    // Copied to an even address: a Buffer from the pool may start at an odd one.
    const bytes = Uint8Array.from(Buffer.from(message.samples, 'base64'));
    process.send?.({ id: message.id, result: await runtime.write(new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1), message.language) });
  } catch (error) { process.send?.({ id: message.id, error: error instanceof Error ? error.message : String(error) }); }
});
