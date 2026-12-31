import type { WorldMemorySensitivity, WorldMemorySourceKind, WorldMemoryIngestRequest } from './worldMemory';
import type { ArticleTopicEvidenceField, ArticleTopicResult } from '../features/global-feed/runtime/canonical-news/canonicalArticleTopics';

export const READER_KNOWLEDGE_SCHEMA_VERSION = 'reader-knowledge/v1' as const;

export type ReaderKnowledgeEntityType =
  | 'person'
  | 'organization'
  | 'location'
  | 'asset'
  | 'product'
  | 'concept'
  | 'other';

export type ReaderKnowledgeSourceField = 'title' | 'body' | 'metadata';

export interface ReaderKnowledgeClassifier {
  dimension: string;
  value: string;
  confidence: number;
  id?: string;
  slug?: string;
  evidence?: { field: ArticleTopicEvidenceField | 'policy'; text: string };
  derivedFromTopicId?: string;
}

export interface RawReaderKnowledgeEvidence {
  localRef: string;
  quote: string;
  sourceField: ReaderKnowledgeSourceField;
  supports: string[];
}

export interface RawReaderKnowledgeEntity {
  localRef: string;
  name: string;
  type: ReaderKnowledgeEntityType;
  role: string;
  aliases: string[];
  identifiers: Array<{ scheme: string; value: string }>;
  classifiers: ReaderKnowledgeClassifier[];
  confidence: number;
  evidenceRefs: string[];
}

export interface RawReaderKnowledgeEvent {
  localRef: string;
  label: string;
  eventType?: string;
  time: string;
  startTime?: string;
  endTime?: string;
  timePrecision?: string;
  status: 'reported' | 'confirmed' | 'planned' | 'ongoing' | 'completed' | 'disputed' | 'unknown';
  description: string;
  participantRefs: Array<{ entityRef: string; role: string }>;
  locationRefs: string[];
  classifiers: ReaderKnowledgeClassifier[];
  confidence: number;
  evidenceRefs: string[];
}

export interface RawReaderKnowledgeConnection {
  localRef: string;
  sourceRef: string;
  targetRef: string;
  predicate: string;
  direction: 'directed' | 'symmetric';
  polarity?: 'positive' | 'negative';
  modality?: 'asserted' | 'alleged' | 'predicted' | 'denied';
  validFrom?: string;
  validTo?: string;
  context: string;
  confidence: number;
  evidenceRefs: string[];
}

export interface RawReaderKnowledgeCausalLink {
  localRef: string;
  causeEventRef: string;
  effectEventRef: string;
  mechanism: string;
  status: 'asserted' | 'inferred' | 'disputed';
  modality?: 'observed' | 'alleged' | 'predicted' | 'counterfactual';
  alternativeCauses?: string[];
  confounders?: string[];
  confidence: number;
  evidenceRefs: string[];
}

export interface RawReaderKnowledgeUncertainty {
  claim: string;
  reason: string;
  impact: 'low' | 'medium' | 'high';
  evidenceRefs: string[];
}

/** Model-facing packet. References are local and are replaced during normalization. */
export interface RawKnowledgeExtractionPacket {
  synopsis: string;
  classifiers: ReaderKnowledgeClassifier[];
  entities: RawReaderKnowledgeEntity[];
  events: RawReaderKnowledgeEvent[];
  connections: RawReaderKnowledgeConnection[];
  causalLinks: RawReaderKnowledgeCausalLink[];
  evidence: RawReaderKnowledgeEvidence[];
  uncertainties: RawReaderKnowledgeUncertainty[];
}

export interface ReaderKnowledgeEvidence {
  id: string;
  quote: string;
  sourceField: ReaderKnowledgeSourceField;
  supports: string[];
  start?: number;
  end?: number;
  verified: boolean;
}

export interface ReaderKnowledgeEntity extends Omit<RawReaderKnowledgeEntity, 'localRef' | 'identifiers' | 'evidenceRefs' | 'confidence'> {
  id: string;
  identityScope: 'source';
  identifiers: Record<string, string>;
  confidence: number;
  evidenceIds: string[];
}

export interface ReaderKnowledgeEvent extends Omit<RawReaderKnowledgeEvent, 'localRef' | 'participantRefs' | 'locationRefs' | 'evidenceRefs' | 'confidence'> {
  id: string;
  identityScope: 'source';
  participants: Array<{ entityId: string; role: string }>;
  locationEntityIds: string[];
  confidence: number;
  evidenceIds: string[];
}

export interface ReaderKnowledgeConnection extends Omit<RawReaderKnowledgeConnection, 'localRef' | 'sourceRef' | 'targetRef' | 'evidenceRefs' | 'confidence'> {
  id: string;
  sourceId: string;
  targetId: string;
  confidence: number;
  evidenceIds: string[];
}

export interface ReaderKnowledgeCausalLink extends Omit<RawReaderKnowledgeCausalLink, 'localRef' | 'causeEventRef' | 'effectEventRef' | 'evidenceRefs' | 'confidence'> {
  id: string;
  causeEventId: string;
  effectEventId: string;
  confidence: number;
  evidenceIds: string[];
}

export interface ReaderKnowledgeUncertainty extends Omit<RawReaderKnowledgeUncertainty, 'evidenceRefs'> {
  evidenceIds: string[];
}

export interface ReaderKnowledgeSource {
  id: string;
  kind: 'article' | 'gmail' | 'feed';
  title: string;
  url?: string;
  publisher?: string;
  publishedAt?: string;
  contentHash: string;
}

export interface KnowledgeExtractionPacket {
  schemaVersion: typeof READER_KNOWLEDGE_SCHEMA_VERSION;
  source: ReaderKnowledgeSource;
  synopsis: string;
  classifiers: ReaderKnowledgeClassifier[];
  entities: ReaderKnowledgeEntity[];
  events: ReaderKnowledgeEvent[];
  connections: ReaderKnowledgeConnection[];
  causalLinks: ReaderKnowledgeCausalLink[];
  evidence: ReaderKnowledgeEvidence[];
  uncertainties: ReaderKnowledgeUncertainty[];
  provenance: {
    extractionMethod: 'reader-model-structured' | 'feed-provisional' | 'structured-source';
    generatedAt: string;
    modelRoute?: string;
  };
}

export interface ReaderKnowledgeContext {
  kind: 'article' | 'gmail' | 'feed';
  title: string;
  content: string;
  url?: string;
  publisher?: string;
  publishedAt?: string;
  modelRoute?: string;
  extractionMethod?: KnowledgeExtractionPacket['provenance']['extractionMethod'];
}

export interface ReaderWorldMemoryProjectionOptions {
  packet: KnowledgeExtractionPacket;
  articleTopicSource?: { title: string; snippet?: string; articleTopics?: ArticleTopicResult };
  worldMemoryId?: string;
  sourceApp?: string;
  sourceKind?: WorldMemorySourceKind;
  scopeKey?: string;
  sensitivity?: WorldMemorySensitivity;
  policy?: WorldMemoryIngestRequest['policy'];
  tags?: string[];
  assessment?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}
