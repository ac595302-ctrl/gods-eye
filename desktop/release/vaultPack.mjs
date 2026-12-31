import fs from 'node:fs';
import path from 'node:path';
import { hash as digest } from 'node:crypto';
import { promisify } from 'node:util';
import { zstdCompress, zstdDecompress, zstdDecompressSync } from 'node:zlib';

/** One database page. A block is stored once, whatever file or snapshot it is in. */
export const BLOCK = 4096;
/** Blocks compressed together: 1 MB, so that neighbours share a dictionary and one block still reads quickly. */
export const GROUP = 256;

const HASH = 16, ENTRY = HASH + 4 + 2 + 2, LEVEL = 3, GROUPS_HELD = 24;
/** Groups being compressed at once, on the thread pool. */
const COMPRESSING = 12;
const EMPTY = 0xffffffff;
const compress = promisify(zstdCompress), decompress = promisify(zstdDecompress), read = promisify(fs.read);

export const blockHash = bytes => digest('sha256', bytes, 'buffer').subarray(0, HASH);

/** Writes a file that is whole or absent, never half. */
export function writeWhole(file, bytes) {
  const handle = fs.openSync(file + '.partial', 'w', 0o600);
  fs.writeSync(handle, bytes);
  fs.fsyncSync(handle);
  fs.closeSync(handle);
  fs.renameSync(file + '.partial', file);
}

/** Block hash to number. Open addressing over typed arrays: two million blocks take 70 MB, a Map of strings a gigabyte. */
export class BlockIndex {
  constructor(expected = 1 << 16) { this.#resize(Math.max(1 << 16, 2 ** Math.ceil(Math.log2(expected * 1.6)))); }

  #resize(capacity) {
    this.capacity = capacity;
    this.hashes = Buffer.alloc(capacity * HASH);
    this.numbers = new Uint32Array(capacity).fill(EMPTY);
    this.count = 0;
  }

  #slot(hash) {
    let at = hash.readUInt32LE(0) & (this.capacity - 1);
    while (this.numbers[at] !== EMPTY && this.hashes.compare(hash, 0, HASH, at * HASH, at * HASH + HASH) !== 0) at = (at + 1) & (this.capacity - 1);
    return at;
  }

  get(hash) {
    const number = this.numbers[this.#slot(hash)];
    return number === EMPTY ? undefined : number;
  }

  set(hash, number) {
    if (this.count * 10 > this.capacity * 7) {
      const { hashes, numbers, capacity } = this;
      this.#resize(capacity * 2);
      for (let at = 0; at < capacity; at++) if (numbers[at] !== EMPTY) this.set(hashes.subarray(at * HASH, at * HASH + HASH), numbers[at]);
    }
    const at = this.#slot(hash);
    if (this.numbers[at] === EMPTY) this.count++;
    hash.copy(this.hashes, at * HASH, 0, HASH);
    this.numbers[at] = number;
  }
}

/** Appends blocks to a pack, compressed by group, and writes the index that finds them again. */
export class PackWriter {
  constructor(file) {
    this.file = file;
    this.handle = fs.openSync(file + '.partial', 'wx', 0o600);
    this.count = 0;
    this.entries = Buffer.alloc(ENTRY * 4096);
    this.group = Buffer.alloc(BLOCK * GROUP);
    this.filled = 0;
    this.slots = 0;
    this.groups = [];
    this.compressing = [];
    this.offset = 0;
  }

  /** Returns the block's place in this pack. */
  add(hash, bytes) {
    if ((this.count + 1) * ENTRY > this.entries.length) this.entries = Buffer.concat([this.entries, Buffer.alloc(this.entries.length)]);
    const at = this.count * ENTRY;
    hash.copy(this.entries, at);
    this.entries.writeUInt32LE(this.groups.length + this.compressing.length, at + HASH);
    this.entries.writeUInt16LE(this.slots, at + HASH + 4);
    this.entries.writeUInt16LE(bytes.length, at + HASH + 6);
    bytes.copy(this.group, this.slots * BLOCK);
    this.filled = this.slots * BLOCK + bytes.length;
    this.slots++;
    if (this.slots === GROUP) this.#flush();
    return this.count++;
  }

  #flush() {
    if (!this.slots) return;
    const raw = this.group.subarray(0, this.filled);
    this.compressing.push(compress(raw, { params: { 100: LEVEL } }));
    this.group = Buffer.alloc(BLOCK * GROUP);
    this.filled = 0;
    this.slots = 0;
  }

  /** Writes groups that are compressed, in order. Call it now and then: it waits only when too many are in the making. */
  async settle(atMost = COMPRESSING) {
    while (this.compressing.length > atMost) {
      const packed = await this.compressing[0];
      fs.writeSync(this.handle, packed);
      this.groups.push({ offset: this.offset, length: packed.length });
      this.offset += packed.length;
      this.compressing.shift();
    }
  }

  /** Returns the pack's size. */
  async close() {
    this.#flush();
    await this.settle(0);
    fs.fsyncSync(this.handle);
    fs.closeSync(this.handle);
    const head = Buffer.alloc(8 + this.groups.length * 12);
    head.writeUInt32LE(this.groups.length, 0);
    head.writeUInt32LE(this.count, 4);
    this.groups.forEach((group, number) => { head.writeDoubleLE(group.offset, 8 + number * 12); head.writeUInt32LE(group.length, 16 + number * 12); });
    writeWhole(indexOf(this.file), Buffer.concat([head, this.entries.subarray(0, this.count * ENTRY)]));
    fs.renameSync(this.file + '.partial', this.file);
    return this.offset;
  }

  abandon() {
    for (const group of this.compressing) group.catch(() => undefined);
    try { fs.closeSync(this.handle); } catch { /* closed already */ }
    fs.rmSync(this.file + '.partial', { force: true });
  }
}

/** Reads blocks back by place, checking each by its hash. */
export class PackReader {
  constructor(file) {
    this.file = file;
    this.index = fs.readFileSync(indexOf(file));
    this.groupCount = this.index.readUInt32LE(0);
    this.count = this.index.readUInt32LE(4);
    this.entries = 8 + this.groupCount * 12;
    this.held = new Map();
  }

  hash(place) {
    const at = this.entries + place * ENTRY;
    return this.index.subarray(at, at + HASH);
  }

  /** Where a block lies: its group, its slot there and its length. */
  where(place) {
    const at = this.entries + place * ENTRY + HASH;
    return { group: this.index.readUInt32LE(at), slot: this.index.readUInt16LE(at + 4), length: this.index.readUInt16LE(at + 6) };
  }

  #packed(number) {
    this.handle ??= fs.openSync(this.file, 'r');
    return { offset: this.index.readDoubleLE(8 + number * 12), bytes: Buffer.allocUnsafe(this.index.readUInt32LE(16 + number * 12)) };
  }

  #keep(number, bytes) {
    if (this.held.size >= GROUPS_HELD) this.held.delete(this.held.keys().next().value);
    this.held.set(number, bytes);
    return bytes;
  }

  #group(number) {
    const held = this.held.get(number);
    if (held) return held;
    const { offset, bytes } = this.#packed(number);
    fs.readSync(this.handle, bytes, 0, bytes.length, offset);
    return this.#keep(number, zstdDecompressSync(bytes));
  }

  /** A group's blocks, read and opened on the thread pool. */
  async group(number) {
    const held = this.held.get(number);
    if (held) return held;
    const { offset, bytes } = this.#packed(number);
    await read(this.handle, bytes, 0, bytes.length, offset);
    return this.#keep(number, await decompress(bytes));
  }

  /** The bytes, when they are the block of this place. */
  checked(place, block) {
    if (blockHash(block).compare(this.hash(place)) !== 0) throw Error(`A stored block is damaged (${path.basename(this.file)}, ${place}).`);
    return block;
  }

  block(place) {
    const { group, slot, length } = this.where(place);
    return this.checked(place, this.#group(group).subarray(slot * BLOCK, slot * BLOCK + length));
  }

  close() {
    if (this.handle !== undefined) fs.closeSync(this.handle);
    this.handle = undefined;
    this.held.clear();
  }
}

export const indexOf = pack => pack.replace(/\.pack$/, '.index');
