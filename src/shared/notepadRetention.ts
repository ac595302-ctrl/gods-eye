import { z } from 'zod';
import { investigationContextSchema } from './investigationContext';

export const NOTEPAD_ID = /^[A-Za-z0-9_-]{1,180}$/;
export const NOTEPAD_PREFIX = 'wm_app_data_notepad-notes_';
export const NOTEPAD_SCOPE = 'notepad-note:';
export const NOTEPAD_BODY_LIMIT = 80_000;
export const NOTEPAD_PICTURE_LIMIT = 450_000;
export const NOTEPAD_SNAPSHOT_LIMIT = 6 * 1024 * 1024;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().regex(NOTEPAD_ID);
const time = z.number().int().nonnegative().max(8_640_000_000_000_000);
const sourceRef = z.object({
 source: z.string().min(1).max(400), title: z.string().max(400).optional(), locator: z.string().max(2000).optional(),
 createdAt: time, context: investigationContextSchema.optional()
}).strict();
const pictureMime = z.enum(['image/avif','image/bmp','image/gif','image/heic','image/heif','image/jpeg','image/png','image/webp']);
export const notepadPictureSchema = z.object({
 id, name: z.string().min(1).max(300), mimeType: pictureMime, size: z.number().int().positive().max(20*1024*1024),
 width: z.number().int().positive().max(1400).optional(), height: z.number().int().positive().max(1400).optional(),
 note: z.string().max(1000).optional(), createdAt: time, dataUrl: z.string().max(NOTEPAD_PICTURE_LIMIT)
}).strict().refine(value => {
 const prefix = 'data:'+value.mimeType+';base64,';
 return value.dataUrl.startsWith(prefix) && (value.dataUrl.length-prefix.length)%4===0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value.dataUrl.slice(prefix.length)) && value.dataUrl.length > prefix.length;
}, 'Invalid raster attachment.');
export const notepadSnapshotSchema = z.object({
 schema: z.literal('gods-eye.notepad.v2'), noteId:id, kind:z.enum(['note','goal']), title:z.string().max(300),
 body:z.string().max(NOTEPAD_BODY_LIMIT), tags:z.array(z.string().min(1).max(400)).max(24),
 sourceRefs:z.array(sourceRef).max(24), attachments:z.array(notepadPictureSchema).max(10),
 missingImages:z.array(z.string().min(1).max(300)).max(12),
 completed:z.boolean(), pinned:z.boolean(), createdAt:time, updatedAt:time
}).strict().refine(value=>new Set(value.attachments.map(item=>item.id)).size===value.attachments.length&&value.updatedAt>=value.createdAt,'Inconsistent note identity or dates.');
export type NotepadSnapshot = z.infer<typeof notepadSnapshotSchema>;
export const notepadReadRefSchema = z.object({
 recordId:z.string().min(1).max(250), sourceId:z.string().regex(/^wm_app_data_notepad-notes_[A-Za-z0-9_-]{1,180}$/),
 namespace:z.string().regex(/^saved-file-[a-f0-9]{16,64}$/), pin:hash.optional()
}).strict();
export type NotepadReadRef = z.infer<typeof notepadReadRefSchema>;
export interface NotepadHeader extends NotepadReadRef {
 pin:string; itemId:string; noteId:string; savedAt:number; title:string; contentDigest:string; expiresAt:string|null; canRestore:boolean;
}
export type NotepadScopeResult = {state:'absent'} | {state:'available'; header:NotepadHeader};
export const notepadSaveSchema=z.object({
 snapshot:notepadSnapshotSchema, itemId:id, expectedPin:hash.nullable()
}).strict();
export type NotepadSaveRequest=z.infer<typeof notepadSaveSchema>;
