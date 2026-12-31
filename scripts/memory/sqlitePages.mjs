import fs from 'node:fs';

/** Which table or index owns a page of an SQLite file, and which pages a write-ahead log carries.
 *
 * Only interior b-tree pages are read: they name their children, so the leaves, about 99% of a large store, are mapped
 * without reading them. A 9 GB store takes seconds instead of the minutes a full `dbstat` scan needs. Pages reached by no
 * b-tree are overflow or free pages. Read-only: pass a copy, never a store that is being written. */
const TABLE_INTERIOR = 5, INDEX_INTERIOR = 2;

export function openPages(file) {
  const handle = fs.openSync(file, 'r'), header = Buffer.alloc(100);
  fs.readSync(handle, header, 0, 100, 0);
  const pageSize = header.readUInt16BE(16) === 1 ? 65536 : header.readUInt16BE(16);
  const page = number => { const bytes = Buffer.alloc(pageSize); fs.readSync(handle, bytes, 0, pageSize, (number - 1) * pageSize); return bytes; };
  return { pageSize, pageCount: Math.floor(fs.statSync(file).size / pageSize), page, close: () => fs.closeSync(handle) };
}

/** @param {Array<{name: string, rootpage: number}>} roots from `sqlite_schema` */
export function pageOwners(file, roots) {
  const pages = openPages(file), owners = new Int32Array(pages.pageCount + 1), names = ['overflow or free'];
  let interior = 0;
  try {
    for (const { name, rootpage } of roots) {
      const owner = names.push(name) - 1, pending = [rootpage];
      while (pending.length) {
        const number = pending.pop();
        if (number < 1 || number > pages.pageCount || owners[number]) continue;
        owners[number] = owner;
        const bytes = pages.page(number), offset = number === 1 ? 100 : 0, kind = bytes[offset];
        if (kind !== TABLE_INTERIOR && kind !== INDEX_INTERIOR) continue;
        interior++;
        const cells = bytes.readUInt16BE(offset + 3), children = [bytes.readUInt32BE(offset + 8)];
        for (let index = 0; index < cells; index++) children.push(bytes.readUInt32BE(bytes.readUInt16BE(offset + 12 + index * 2)));
        // The level under this one is leaves when its first child is: those are mapped without being read.
        const first = children[0] >= 1 && children[0] <= pages.pageCount ? pages.page(children[0])[children[0] === 1 ? 100 : 0] : 0;
        if (first === TABLE_INTERIOR || first === INDEX_INTERIOR) pending.push(...children);
        else for (const child of children) if (child >= 1 && child <= pages.pageCount) owners[child] = owner;
      }
    }
  } finally { pages.close(); }
  return { owner: number => names[owners[number] || 0], names, interior, pageCount: pages.pageCount, pageSize: pages.pageSize };
}

/** Page numbers in a write-ahead log, one entry per frame, in the order they were written. */
export function walFrames(walFile, fromByte = 32) {
  if (!fs.existsSync(walFile)) return [];
  const handle = fs.openSync(walFile, 'r'), header = Buffer.alloc(32), frames = [];
  try {
    if (fs.readSync(handle, header, 0, 32, 0) < 32) return [];
    const pageSize = header.readUInt32BE(8), size = fs.fstatSync(handle).size, frame = Buffer.alloc(16), salt = header.subarray(16, 24);
    for (let at = fromByte; at + 24 + pageSize <= size; at += 24 + pageSize) { fs.readSync(handle, frame, 0, 16, at); if (frame.subarray(8, 16).equals(salt)) frames.push({ page: frame.readUInt32BE(0), commit: frame.readUInt32BE(4) > 0 }); else break; }
    return frames;
  } finally { fs.closeSync(handle); }
}
