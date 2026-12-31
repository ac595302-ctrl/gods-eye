import {z} from 'zod';

/** Selection is a request to locate literal text, never source or grant authority. */
export const newsPassageRequestSchema=z.object({articleId:z.string().min(1).max(180),revisionId:z.string().min(1).max(180),text:z.string().trim().min(1).max(8000)}).strict();
export type NewsPassageRequest=z.infer<typeof newsPassageRequestSchema>;
export const retainedNewsPassageSchema=newsPassageRequestSchema.extend({sourceId:z.string().min(1).max(180),namespace:z.string().min(1).max(80),start:z.number().int().nonnegative(),end:z.number().int().positive()}).strict();
export type RetainedNewsPassage=z.infer<typeof retainedNewsPassageSchema>;

export interface RetainedReaderSource {
 schema:'gods-eye.reader-source/v1';articleId:string;revisionId:string;sourceUrl:string;
 publisherCanonicalUrl?:string;
 title:string;publisher:string;text:string;htmlContent:string;extractionMethod:string;
 media?:import('../features/article-reader/contracts/readerArticle').ReaderMediaPacket;
}
export interface ReaderSourceReceipt {objectId:string;sourceId:string;namespace:string;sha256:string;replayed:boolean;characters:number}
export const retainedPublisherPinSchema=z.object({
 objectId:z.string().min(1).max(180),sourceId:z.string().min(1).max(300),
 namespace:z.string().regex(/^large-reader-source-[a-f0-9]{48}$/),sha256:z.string().regex(/^[a-f0-9]{64}$/),
}).strict().refine(pin=>pin.namespace.endsWith(pin.sha256.slice(0,48)),'The publisher original does not match its hash locator.');
export type RetainedPublisherPin=z.infer<typeof retainedPublisherPinSchema>;

export {READER_SOURCE_KEPT,normalizePassageText,retainReaderSource} from './readerSourceClient';
