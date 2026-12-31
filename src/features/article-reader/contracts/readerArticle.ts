export interface ParsedArticle {
  title: string;
  content: string;
  htmlContent: string;
  excerpt: string;
  byline: string;
  siteName: string;
  length: number;
  sourceUrl?: string;
  publisherCanonicalUrl?: string;
  diagnostics?: {
    publisherStatus?: number;
    publisherUnavailable?: boolean;
    offlineCopy?: boolean;
    accessRestricted?: boolean;
    previewOrigin?: string;
    [detail: string]: unknown;
  };
  extractionMethod?: string;
  media?: ReaderMediaPacket;
}
export interface SourceFrameSnapshot {
  title: string;
  url: string;
  html: string;
  text: string;
  byline?: string;
  siteName?: string;
  fetchedAt?: string;
  extractionMethod?: string;
  error?: string;
  media?: ReaderMediaPacket;
  diagnostics?: Record<string, any>;
}
export interface ReaderVideoMedia {
  kind: 'direct' | 'iframe' | 'source';
  url: string;
  embedUrl?: string;
  contentType?: string;
  poster?: string;
  title?: string;
  provider?: string;
  duration?: string;
  width?: number;
  height?: number;
  source: string;
}
export interface ReaderMediaPacket { videos?: ReaderVideoMedia[]; }
