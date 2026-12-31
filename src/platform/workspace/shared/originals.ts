import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';
/** 'record-body': the saved body of one Memory record (a sheet, deck, document, report or long app record). Its record
 * lists it, and older bodies stay for that record's versions; Unified Files never lists one as a file of its own.
 * Before 13 Dec 2026 every older body showed there as a "Saved file" under its storage name (<id>.sheet.json.gz). */
export type OriginalRole='record-body';
export const originalRole=(value:unknown):OriginalRole|undefined=>value==='record-body'?value:undefined;
export interface RetainedOriginal {id:string;name:string;mimeType:string;bytes:number;sha256:string;createdAt:string;trashedAt?:string;buildingView?:'files'|'world-map';role?:OriginalRole|'map-picture';mapParent?:CanonicalParentPin}
export const ORIGINAL_MAX_BYTES=32*1024*1024;
export const ORIGINAL_LIBRARY_MAX_BYTES=512*1024*1024;
/** Large-original tier: streamed, compressed and encrypted in chunk files (largeOriginalStore.ts). A room-scale splat
 * capture is 200 MB to 1 GB; long recordings also exceed the 32 MiB single-blob limit. */
export const LARGE_ORIGINAL_MAX_BYTES=2*1024*1024*1024;
export const LARGE_ORIGINAL_LIBRARY_MAX_BYTES=16*1024*1024*1024;
