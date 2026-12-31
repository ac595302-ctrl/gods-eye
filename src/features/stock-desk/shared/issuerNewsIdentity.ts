/** A locator for the edition read by Stock Desk from Unified Memory. The
 * Article Reader rechecks it before releasing text or enabling research. */
export interface IssuerNewsIdentity {
  objectId: string;
  canonicalArticleId?: string;
  canonicalRevisionId?: string;
  sourceId?: string;
  sourceHash?: string;
  recordRevision?: number;
}
