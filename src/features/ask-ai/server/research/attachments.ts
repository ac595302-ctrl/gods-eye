import crypto from 'node:crypto';
import type { ResearchAttachment, ResearchAttachmentContent } from '../../../../shared/externalResearch';
import { ResearchError } from './researchService';
import { archiveExtension, readZip, readTar } from './archiveReader';
import { isOffice, officeText } from './officeReader';
import { mediaProjection, pageMediaProjection, type PageMedia } from './mediaReader';
import { SpeechError, speechStatus } from '../../../../platform/speech/server/speechService';

export const ATTACHMENT_LIMITS = { files: 8, fileBytes: 8 * 1024 * 1024, totalBytes: 20 * 1024 * 1024, storeBytes: 64 * 1024 * 1024, textChars: 60_000, ttlMs: 30 * 60_000 } as const;
const binaryExtensions = new Set('exe dll bin so dylib zip gz tar tgz bz2 xz 7z rar doc docx xls xlsx ppt pptx odt ods odp mp3 mp4 wav ogg flac mov avi webm heic avif gif tiff tif psd sqlite db wasm'.split(' '));
function detect(data: Buffer, name: string): { kind: ResearchAttachment['kind']; mime: string } {
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { kind: 'image', mime: 'image/png' };
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  if (data.subarray(0, 5).toString() === '%PDF-') return { kind: 'pdf', mime: 'application/pdf' };
  if (isOffice(name) && data.subarray(0, 2).toString() === 'PK') return { kind: 'office', mime: 'application/octet-stream' };
  if (archiveExtension(name)) return { kind: 'archive', mime: /zip$/i.test(name) ? 'application/zip' : 'application/x-tar' };
  if (/\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(name)) return { kind: 'audio', mime: 'audio/wav' };
  if (/\.(mp4|mov|webm|mkv)$/i.test(name)) return { kind: 'video', mime: 'video/mp4' };
  const extension = name.toLowerCase().split('.').pop() || '';
  if (binaryExtensions.has(extension) || data.some(byte => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) throw new ResearchError('attachment_type', `${/^[a-z0-9]{1,8}$/.test(extension) && binaryExtensions.has(extension) ? extension.toUpperCase() + ' files are' : 'This file is'} not supported. Use PNG, JPEG or WEBP images, PDF, DOCX/XLSX/PPTX, OpenDocument, ZIP/TAR, common audio/video, or UTF-8 text. Legacy Office binaries, executables, encrypted archives and folders are not supported.`);
  try { new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { throw new ResearchError('attachment_encoding', 'Text/code attachments must use UTF-8 encoding.'); }
  return { kind: 'text', mime: 'text/plain' };
}

/** Operator-only, ephemeral staging. IDs are random capabilities, not filesystem paths. */
export class ResearchAttachments {
  private entries = new Map<string, { value: ResearchAttachmentContent; original: Uint8Array; bytes: number; projectionBytes: number; expires: number }>();
  private pendingBytes = 0;
  private pendingCount = 0;
  private generation = 0;
  constructor(private readonly now = Date.now, private readonly pdfText = async (data: Buffer) => {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data });
    try { return (await parser.getText()).text; } finally { await parser.destroy(); }
  }) {}
  private prune() { for (const [id, entry] of this.entries) if (entry.expires <= this.now()) this.entries.delete(id); }
  /** `media`: what the page read from a recording or clip, when this computer has no tool that opens it. */
  async add(rawName: string, data: Buffer, signal?: AbortSignal, media?: PageMedia): Promise<ResearchAttachment> {
    if (signal?.aborted) throw new ResearchError('attachment_cancelled', 'Attachment processing cancelled.');
    this.prune();
    const name = rawName.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 180).trim();
    if (!name || !data.length || data.length > ATTACHMENT_LIMITS.fileBytes) throw new ResearchError('attachment_size', 'Choose a nonempty file of at most 8 MB.');
    const storedBytes = [...this.entries.values()].reduce((sum, item) => sum + item.bytes, 0);
    if (this.pendingCount >= 4 || this.entries.size + this.pendingCount >= 128 || storedBytes + this.pendingBytes + data.length > ATTACHMENT_LIMITS.storeBytes) throw new ResearchError('attachment_capacity', 'Attachment staging is full. Remove unused files or try again later.', 429);
    const type = detect(data, name);
    const generation = this.generation;
    this.pendingBytes += data.length;
    this.pendingCount += 1;
    try {
      let text: string | undefined;
      let projection: Pick<ResearchAttachmentContent, 'audio' | 'frames'> = {};
      if (type.kind === 'text') text = data.toString('utf8');
      if (type.kind === 'pdf') {
        try { text = await this.pdfText(data); } catch { throw new ResearchError('attachment_pdf', 'This PDF could not be read. Export an unlocked, text-based PDF or attach screenshots.'); }
        if (!text.trim()) throw new ResearchError('attachment_pdf', 'This PDF has no readable text. Attach screenshots for scanned pages.');
      }
      try {
        if (type.kind === 'office') { text = await officeText(name, data); if (!text.trim()) throw new Error('No readable document text found.'); }
        if (type.kind === 'archive') {
          const members = /zip$/i.test(name) ? await readZip(data) : await readTar(data, /\.(gz|tgz)$/i.test(name));
          const sections: string[] = [];
          for (const member of members) {
            let content = '[binary member listed, not executed or recursively unpacked]';
            if (isOffice(member.name)) content = await officeText(member.name, member.data);
            else if (!member.data.some(byte => byte < 32 && ![9, 10, 13].includes(byte))) { try { content = new TextDecoder('utf-8', { fatal: true }).decode(member.data); } catch { /* binary listing only */ } }
            sections.push(`File: ${member.name} (${member.data.length} bytes)\n${content.slice(0, ATTACHMENT_LIMITS.textChars)}`);
            if (sections.join('\n\n').length > ATTACHMENT_LIMITS.textChars) break;
          }
          text = `Archive contains ${members.length} files. Text excerpts follow; binary files are listed only. No archive code is executed.\n${sections.join('\n\n')}`;
        }
        if (type.kind === 'audio' || type.kind === 'video') { const read = await (media ? pageMediaProjection(media, type.kind === 'video', signal) : mediaProjection(data, type.kind === 'video', signal)); text = read.text; projection = { audio: read.audio, frames: read.frames }; }
      } catch (error) {
        if (error instanceof SpeechError) throw new ResearchError(error.problem, error.message, speechStatus(error));
        throw new ResearchError('attachment_decode', error instanceof Error ? error.message : 'The file could not be decoded.');
      }
      if (signal?.aborted || generation !== this.generation) throw new ResearchError('attachment_cancelled', 'Attachment processing cancelled.');
      const note = type.kind === 'office' ? 'Extracted text and cached cells · no macros or formula execution' : type.kind === 'archive' ? 'Bounded text extraction · binary members listed only' : type.kind === 'video' ? 'Sampled frames + local speech transcript · up to 3 minutes' : type.kind === 'audio' ? 'Local machine-generated speech transcript · review recognition errors' : undefined;
      const metadata: ResearchAttachment = { id: crypto.randomUUID(), name, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), ...type, ...(note ? { note } : {}), ...(text && text.length > ATTACHMENT_LIMITS.textChars ? { truncated: true } : {}) };
      const value: ResearchAttachmentContent = { ...metadata, ...projection, ...(text !== undefined ? { text: text.slice(0, ATTACHMENT_LIMITS.textChars) } : { data: new Uint8Array(data) }) };
      const original = value.data || new Uint8Array(data);
      const projectionBytes = (value.data?.byteLength || 0) + (value.text?.length || 0) * 2 + (value.audio?.byteLength || 0) + (value.frames || []).reduce((sum, frame) => sum + frame.data.byteLength, 0);
      const bytes = projectionBytes + (value.data ? 0 : original.byteLength);
      if ([...this.entries.values()].reduce((sum, item) => sum + item.bytes, 0) + this.pendingBytes - data.length + bytes > ATTACHMENT_LIMITS.storeBytes) throw new ResearchError('attachment_capacity', 'Decoded attachments exceeded staging capacity.', 429);
      this.entries.set(metadata.id, { value, original, bytes, projectionBytes, expires: this.now() + ATTACHMENT_LIMITS.ttlMs });
      return metadata;
    } finally { this.pendingBytes -= data.length; this.pendingCount -= 1; }
  }
  /** Decode using the same capacity and format checks. No reusable upload ID is issued. */
  async decodePrivatePart(name: string, data: Buffer, others: string[], signal: AbortSignal) {
    const part = await this.add(name, data, signal);
    try { return this.resolve([...others, part.id]).at(-1)!; }
    finally { this.remove(part.id); }
  }
  resolve(ids: string[]): ResearchAttachmentContent[] {
    this.prune();
    if (ids.length > ATTACHMENT_LIMITS.files || new Set(ids).size !== ids.length) throw new ResearchError('attachment_count', 'Choose up to eight distinct attachments.');
    const values = ids.map(id => {
      const entry = this.entries.get(id);
      if (!entry) throw new ResearchError('attachment_expired', 'An attachment expired or the server restarted. Remove it and attach the file again.');
      return entry.value;
    });
    if (values.reduce((sum, value) => sum + value.size, 0) > ATTACHMENT_LIMITS.totalBytes) throw new ResearchError('attachment_size', 'Combined attachments must be at most 20 MB.');
    if (ids.reduce((sum, id) => sum + this.entries.get(id)!.projectionBytes, 0) > ATTACHMENT_LIMITS.totalBytes) throw new ResearchError('attachment_size', 'Decoded attachments exceed 20 MB. Split recordings across messages.');
    if (values.reduce((sum, value) => sum + (value.text?.length || 0), 0) > ATTACHMENT_LIMITS.textChars) throw new ResearchError('attachment_text', 'Combined document text exceeds 60,000 characters. Split it across messages.');
    return values;
  }
  original(id: string) {
    this.prune();
    const entry = this.entries.get(id);
    return entry ? { bytes: entry.original, mime: entry.value.mime } : null;
  }
  remove(id: string) { this.entries.delete(id); }
  clear() { this.generation++; this.entries.clear(); }
}
