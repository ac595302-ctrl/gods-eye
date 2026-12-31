export interface ResearchMemoryReceipt {
  status: 'retained' | 'skipped' | 'failed';
  objectId?: string;
  /** Retained analysis version; the object ID remains the original article. */
  analysisVersionId?: string;
  sourceCount: number;
  reusedCount: number;
  omittedCount?: number;
  reason?: string;
}
export const PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE = 'large-private-research-attachment';
