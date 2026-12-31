import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { transportStreamSound } from '../src/features/global-feed/server/radio/transportStream';

// The sound inside a live station's transport stream, for a computer without FFmpeg (synthetic bytes and a test tone).
const packet = (id: number, first: boolean, payload: number[]) => {
  const room = 184 - payload.length, head = [0x47, (first ? 0x40 : 0) | id >> 8, id & 255];
  // The rest of a packet is filled in the adaptation field, as a real multiplexer does.
  return room ? [...head, 0x30, room - 1, ...(room > 1 ? [0, ...new Array(room - 2).fill(0xff)] : []), ...payload] : [...head, 0x10, ...payload];
};
const table = (id: number, body: number[]) => packet(id, true, [0, id ? 2 : 0, 0xb0, body.length + 9, 0, 1, 0xc1, 0, 0, ...body, 0, 0, 0, 0]);
const frames = Array.from({ length: 400 }, (_, at) => at % 251);
const stream = Uint8Array.from([
  ...table(0, [0, 1, 0xe0 | 0x10, 0x00]), // the map is packet 0x1000
  ...table(0x1000, [0xe1, 0x01, 0xf0, 0, 0x1b, 0xe1, 0x00, 0xf0, 0, 0x0f, 0xe1, 0x01, 0xf0, 0]), // pictures 0x100, sound 0x101
  ...packet(0x100, true, [0, 0, 1, 0xe0, 9, 9, 9]),
  ...packet(0x101, true, [0, 0, 1, 0xc0, 0, 0, 0x80, 0x80, 5, 1, 2, 3, 4, 5, ...frames.slice(0, 170)]),
  ...packet(0x101, false, frames.slice(170, 354)), ...packet(0x101, false, frames.slice(354)),
]);
assert.equal(stream.length % 188, 0);
assert.deepEqual([...transportStreamSound(stream)!], frames);
assert.deepEqual([...transportStreamSound(Uint8Array.from([1, 2, 3, ...stream]))!], frames, 'a sample that starts inside a packet');
assert.equal(transportStreamSound(Uint8Array.from({ length: 4000 }, (_, at) => at % 7)), null); assert.equal(transportStreamSound(new Uint8Array(10)), null);
// Checked against a real multiplexer where one is installed.
const root = mkdtempSync(path.join(os.tmpdir(), 'godseye-stream-test-'));
try {
  const file = path.join(root, 'tone.ts');
  let tools = true;
  try { execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=2', '-c:a', 'aac', '-f', 'mpegts', file]); } catch { tools = false; }
  if (tools) {
    const sound = transportStreamSound(readFileSync(file))!; writeFileSync(path.join(root, 'tone.aac'), sound);
    assert.equal(sound[0], 0xff); assert.equal(sound[1] & 0xf0, 0xf0, 'AAC frames with their own headers');
    const seen = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_streams', '-of', 'json', path.join(root, 'tone.aac')], { encoding: 'utf8' })).streams[0];
    assert.equal(seen.codec_name, 'aac'); assert.ok(Number(seen.nb_read_packets) >= 85, `two seconds of sound (${seen.nb_read_packets} frames)`);
  } else console.log('SKIP: the check against a real multiplexer needs FFmpeg.');
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('Transport stream: the sound of a live segment comes out whole, other bytes are left alone.');
