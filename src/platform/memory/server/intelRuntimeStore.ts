import {inspectStockTrace} from './sources/stockTrace';
import {sportsObservationNamespace} from './sources/sportsCitation';
import {checkEditorOwnership, editorCollision, editorCreation, editorKey} from './identity/editorConnections';
import { checkMarketSource, clearMarketPresentation, marketHead, repairMarketHeads } from './sources/marketSnapshotHeads';
import {acknowledgeDeskBody} from './deskPermit';
import {deskDocumentAuthority} from './deskDocumentAuthority';
import { repairSportsSource, repairSportsRecord, sportsHead, sportsWriteBase, validateSportsSection, sectionUnavailable, type SportsSection, type SportsSlot } from './sources/sportsSections';
import { reportGrantState } from '../../../shared/situationUse';
import { placeIndexCurrent, placeIndexWriter } from './hierarchy/placeSearch';
import { namedBackgroundWork } from '../../process/server/backgroundWork';
import {checkSavedNeuralLayer} from './savedNeuralLayer';
import {studioReadPin, studioReportStatus, checkStudioPart, checkStudioReportCapture, type StudioPurpose} from './sources/studioRead';
import {inheritLibraryCapture} from './libraryCaptureLineage';
import {boundFilePolicy, checkFileRequest, exactFileReplay, fileCaptureProof, fileProjectionOwner, fileRevisionNumber, reservedFile} from './fileCapture';
import { checkMapCaptureFile } from '../../workspace/server/originalMapParent';
import { librarySubtypeSql } from './catalog/librarySubtypeSql';
import {retainReaderSourceSnapshot,readReaderSourceSnapshot} from '../../../features/article-reader/server/sourceSnapshot';
import { readMemoryHealth } from './health/memoryHealth';
import { applyNeedOverrides, describeRecordTypes, readCoverageGap, readTypeCoverage, setRequirementNeed } from './types/recordTypes';
import { actOnAttention, attentionReadNeeded, invalidateAttention, readAttention, readAttentionRules, type AttentionOwner, type AttentionRuleItems } from './attention/memoryAttention';
import { APP_RECORD_TEXT_VERSION, appRecordText } from './sources/appRecordText';
import { decideRelationCandidate, ensureRelationCandidateIndexes, reopenRelationCandidate } from './attention/relationCandidates';
import { ensureRecordActions } from './attention/recordActions';
import { followAttention, followRecord, listFollows, markFollowSeen, readFollowState, unfollowRecord } from './attention/follows';
import { OperationalCountsCache, keptCounts, recentNow, type RecordCheckReader } from './attention/operationalScan';
import { readGrowth, type GrowthStep } from './attention/recentGrowth';
import { actOnRecord, readRecordDossier, type DossierOwner } from './dossier/recordDossier';
import { readObjectIdentityCandidates } from './identity/objectIdentityCandidates';
import { lexicalRecordSearch, spellingVariants } from './search/lexicalRecordSearch';
import {LensMemory,reservedLensFinding} from '../../../features/lens/server/lensMemoryOwner';
import {isLegacyDossierSource,isLegacyDossierNamespace,legacyDossierRequestSchema,legacyDossierArchiveBodySchema,
 legacyDossierArchiveNamespace,legacyDossierArchivePacket,LEGACY_DOSSIER_ARCHIVE_PREFIX,LEGACY_DOSSIER_ARCHIVE_MAX_BYTES,LEGACY_DOSSIER_FIXED_NAMESPACE,
 type LegacyDossierReceipt} from '../../../shared/legacyDossierArchive';
import {serializeWorldMemoryCapture} from '../../../features/unified-memory/runtime/worldMemoryStructuredCapture';
import {APP_MEMORY_RECORD_TYPES,appMemoryRecordType,normalizeMemoryRecordLabels,sourceCaptureRecordType,sourceCaptureSummary,SOURCE_CAPTURE_RECORD_TYPES,SOURCE_CAPTURE_SENSITIVITIES} from '../../../shared/memoryRecordContracts';
import type {ArticleRevisionRow} from '../../../shared/articleRevisions';
import {readMemoryRecord,type MemoryRecordQuery} from './recordDetail';
import {countSubjectSources,evidenceLearnedSince,freezeEvidencePack,readEvidencePack,type FreezeEvidencePackInput} from './evidence/asOfEvidencePack';
import {readEventChain,type EventChain,type EventChainInput} from './analysis/eventChain';
import {eventChainGroups} from './analysis/eventChainGroups';
import {freezeAnalysisChain,readAnalysisChain,type FreezeAnalysisChainInput} from './analysis/analysisChainBundle';
import {retainCanonicalReaderAnalysis,readCanonicalReaderAnalysis} from '../../../features/article-reader/server/canonicalAnalysis';
import {readLiveCanonicalFeedReferences,resolveCanonicalFeedReferences,type FeedReferenceInput} from './canonicalFeedReferences';
import {readCanonicalNewsStories,type StoryReferenceInput} from './canonicalNewsStoryReferences';
import {articlePlaceInputDigest,ARTICLE_PLACE_CONTENT_BOUND,ARTICLE_PLACE_RESOLVER_VERSION,isCurrentArticlePlace,type ArticlePlaceResult} from '../../../features/world-map/runtime/geographic-data/articlePlace';
import {previewReviewedSplit,applyReviewedSplit,type ReviewedSplitInput} from './identity/reviewedSplit';
import { createNewsMentionPerson,projectNewsActors,repairNewsActorBatch,readNewsActorReview,reviewNewsActorMention,listNewsActorTargets} from '../../../features/global-feed/server/canonical/newsActorProjection';
import {liveObjectSourceCountSql,objectSourceIdsSql} from './memoryProvenanceSql';
import { createEntityEditor } from './identity/entityEditing';
import {ENTITY_IDENTITY_POLICY,withoutIdentityAnchors,entityIdentityConflict,findAnchoredEntity,identityAnchors,normalizeEntityAlias,rowIdentity,synchronizeEntityIdentity,synchronizeEntitySearchAliases} from './identity/entityIdentity';
import {repairSplitOrganizations} from './identity/organizationIdentity';
import {captureMergeSnapshot,restoreMergeSnapshot,withoutLaterLineage,type MergeSnapshot} from './identity/mergeCorrections';
import {readResearchIdentityMatches} from './identity/readResearchIdentity';
import type {ResearchIdentifier,ReviewedIdentityMatch} from '../../../shared/researchIdentity';
import {relationSupportMetadata} from '../../../features/unified-memory/runtime/relationSupportMetadata';
import {readEntityEvidence} from './identity/readEntityEvidence';
import {readWorldMemoryObject,readWorldMemoryObjectsByIds,readWorldMemoryObjectRedirect,resolveReadWorldMemoryObjectIdentity,type WorldMemoryObjectIdentityResolution} from './identity/readObjects';
import {carryHierarchyAfterRewire,closeHierarchyLink,declareHierarchyCoverage,hierarchyKeyAfterRewire,linkHierarchy,reviewHierarchyLink,type HierarchyLinkInput,type HierarchyWriteOwner} from './hierarchy/hierarchyWrite';
import {expandHierarchyScope,readHierarchyAncestors,readHierarchyDescendants,readHierarchyLinks,readHierarchyParentsBatch,readIssuerFamily,readRecordsInHierarchyScope,rollupHierarchyMeasure,type HierarchyReadOwner} from './hierarchy/hierarchyRead';
import {hierarchyClosureNeedsBackgroundRebuild,readHierarchyClosureState,rebuildHierarchyClosure,refreshHierarchyClosure,scheduleHierarchyClosureRebuild} from './hierarchy/hierarchyClosure';
import {linkAdmittedHierarchy,type HierarchyClaim} from './hierarchy/admissionLinker';
import type {HierarchyMeasure,HierarchyMeasureValue,HierarchyScope} from '../../../shared/memoryHierarchy';
import crypto from 'node:crypto';
import { readerAnalysisSources, readerAnalysisCandidates, projectReaderEntities, type ReaderAnalysisSource } from '../../../features/article-reader/server/analysisSources';
import type { ReaderSummary, ReaderSummaryInput } from '../../../features/article-reader/server/readerSummary';
import {buildingImportPolicy} from '../../workspace/server/buildingImportPolicy';
import {readWorldMemorySources,readWorldMemorySourceById,type WorldMemorySourceListInput} from './sources/readSources';
import {eraseAfterHardDelete,overwritingFreedSpace,tracesOfSource} from './sources/eraseDeleted';
import {deleteTrashedAppData,liveAppDataByApp,moveAppDataToTrash,readTrashedAppData,restoreTrashedAppData,trashedAppDataCounts,trashedRecordPreview,type TrashSelection} from './sources/appDataTrash';
import {deleteRecordsOfFile,moveRecordsToTrash,restoreRecordsOfFile,trashRecordsOfFiles} from './sources/fileTrash';
import {readEchoMemoLifecycle,withdrawEchoMemo,restoreEchoMemo} from './sources/echoMemoLifecycle';
import {echoMemoHeader,readEchoMemo,checkEchoMemo} from './sources/echoMemoRead';
import {resolveNotepadScope,openNotepadSnapshot,saveNotepadSnapshot,guardNotepadCapture} from './sources/notepadRetention';
import type {NotepadReadRef,NotepadSaveRequest} from '../../../shared/notepadRetention';
import type {EchoMemoReadRef} from '../../../shared/echoMemoRead';
import {keptOriginalIds,trashOriginalRows} from '../../workspace/server/originalTrash';
import {readWorldMemoryCatalog,type WorldMemoryCatalogInput} from './catalog/readCatalog';
import {readWorldMemoryIdentityCandidates,type IdentityCandidatePageInput} from './identity/readIdentityCandidates';
import {readReviewBoard,type ReviewBoardInput} from './attention/reviewBoard';
import {decideReviewItem,undoReviewItem,type ReviewOwner} from './attention/reviewDecide';
import type {ReviewAnswerInput,ReviewOutcome,ReviewReceipt} from '../../../shared/reviewDecisions';
import {readWorldMemoryRelations,readWorldMemoryRelation,type WorldMemoryRelationReadInput} from './relations/readRelations';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { signalNewsRevisionCreated } from './newsRevisionSignal';
import { readDerivedConnections } from './hierarchy/derivedConnections';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';
import { getWorkspaceDb, workspaceStore } from '../../workspace/server/workspaceStore';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { stableHash } from '../../../utils/stableHash';
import { isAppStockNewsImageUrl } from '../../../utils/newsImageProvenance';
import {
  INTEL_STAGE_BLUEPRINT,
  type BenchmarkCase,
  type BenchmarkResult,
  type AgentMemory,
  type BrowserAdapterHealth,
  type BrowserAccountProfile,
  type BudgetReservation,
  type ClaimValidationReport,
  type CognitiveStateJob,
  type CognitiveSupervisorSnapshot,
  type EvaluationCase,
  type EvaluationRun,
  type IntelBudgetAmount,
  type IntelBudget,
  type IntelBudgetLedger,
  type IntelCheckpoint,
  type IntelFailureRecord,
  type IntelRun,
  type IntelRunEvent,
  type IntelRunMode,
  type IntelRunSnapshot,
  type IntelRunStatus,
  type IntelSkillVersion,
  type IntelStage,
  type IntelStageId,
  type IntelTask,
  type InvestigationIR,
  type InvestigationPlan,
  type ModelBenchmarkRecord,
  type ModelPerformanceProfile,
  type PatchDeployment,
  type PromptModuleVersion,
  type LearningPatch,
  type TechnicalAuditReport,
  type UserFeedbackEvent,
  type QueryPerformanceRecord,
  type ComparisonPair,
  type RoutingDecision,
  type RunArtifact,
  type SourceAuthorityProfile,
  type V4ComparisonRun,
} from '../../../types/intelRuntime';
import { CURATED_MODEL_BENCHMARKS } from '../../../features/intel-search/runtime/settings/modelBenchmarkRegistry';
import { runIntelRuntimeMigrations } from './intelRuntimeMigrations';
import { compileSwarmManifest, hashSwarmManifest, validateSwarmManifest } from '../../../features/intel-search/runtime/swarms/swarmManifest';
import { expandCompiledSwarmTasks } from '../../../features/intel-search/runtime/swarms/swarmRuntimeAdapter';
import { planSwarmGraphExecution } from '../../../features/intel-search/runtime/swarms/swarmGraphRuntime';
import type {
  SwarmCompilationResult,
  SwarmCompileOptions,
  SwarmManifest,
  SwarmModelProfile,
  SwarmRunOverrides,
  SwarmValidationResult,
} from '../../../types/swarm';
import {
  buildHybridMemoryRecord,
  rankHybridAgentMemories,
  rankHybridMemoryRecords,
  type HybridMemoryRecord,
  type MemoryGraphEdge,
  type MemoryGraphNode,
} from '../../../features/unified-memory/runtime/unifiedMemoryEngine';
import {
  WORLD_MEMORY_EMBEDDING_DIMENSIONS,
  buildWorldMemoryGraph,
  canonicalWorldMemoryObjectKey,
  canonicalWorldMemoryRelationKey,
  deriveReadableWorldMemoryTitle,
  isRenderableWorldMemoryNode,
  normalizeEmbedding,
  normalizeWorldMemoryText,
  resolveWorldMemoryPolicyEnvelope,
  sanitizeWorldMemoryLabel,
  summarizeWorldMemoryText,
  tokenizeWorldMemory,
  worldMemoryChunkText,
  worldMemoryContentHash,
  worldMemoryPolicyRevision,
  approvedPolicyRevision,
} from '../../../features/unified-memory/runtime/worldMemoryEngine';
import { intersectSourcePolicies, sourcePolicyExpiry, type SourcePolicy } from '../adapter/sourcePolicy';
import { canonicalParentPinSchema, sameCanonicalSourceVersions, type CanonicalParentPin } from '../../../shared/canonicalParentPins';
import { hasPrivateMarketTie, protectPriorAlertReasons, legacyPortfolioView, mayReadPersonalMarket, personalLists, personalMarketFloor, protectPersonalMarkets } from './sources/personalMarketSources';
import { linkedSituationAlertCurrentSql } from './linkedSituationAlertPolicy';
import {readWorldMemoryChunkText,registerWorldMemoryChunkText,worldMemoryChunkTextSql} from './worldMemoryChunkText';
import {completedStagingColumns,readStagingBatchPayload,stagingBatchResult,STAGING_RESULT_COLUMNS,type StagingBatchRow} from './storage/stagingBatchPayloads';
import {coldTierUsage,type ColdSegmentCache,type ColdTierContext} from './coldTier/coldTier';
import {projectionEventCompaction} from './storage/projectionEventRetention';
import {walFrames} from './walCheckpointLane';
import {runMemoryStorageMaintenance} from './storage/storageMaintenance';
import {sourceAppCountsComplete} from './storage/sourceAppCounts';
import {PAYLOAD_LIMIT_BYTES,payloadContent,SourcePayloads} from './storage/sourcePayloads';
import {sameCaptureAsKept} from './unchangedCapture';
import { knownInPublic, ownRecordIds } from './search/ownRecords';
import {readSourceGraphs,sourceGraphRowsFromBuild,sourceGraphTotals,writeSourceGraph,type SourceGraphEdgeRow,type SourceGraphNodeRow} from './storage/sourceGraphs';
import {FeedRetention} from './storage/feedRetention';
import {readStorageSettings,saveStorageSettings} from './storage/storageSettings';
import {
  createWorldMemoryDeliveryIdentity,
  deriveWorldMemorySourceId,
  createWorldMemoryIngressEnvelope,
} from '../../../features/unified-memory/runtime/worldMemoryIngressIdentity';
import {
  getWorldMemoryRelationDefinition,
  normalizeWorldMemoryRelationType,
  validateWorldMemoryRelationEndpoints,
} from '../../../features/unified-memory/runtime/worldMemoryRelationOntology';
import {
  assertWorldMemoryProducerMaySubmitFromClient,
  assertWorldMemoryWriteEffectsWithinBudget,
  getWorldMemoryProducerPolicy,
  resolveWorldMemoryProjectionPolicy,
} from '../../../features/unified-memory/runtime/worldMemoryWritePolicy';
import {
  resolveWorldMemoryReadPolicy,
  worldMemoryReadPolicyFingerprint,
  type WorldMemoryReadPolicyProfile,
} from '../../../features/unified-memory/runtime/worldMemoryReadPolicy';
import { changeConfidenceGroup, aggregateWorldMemoryConfidence, confidenceScorecard, confidenceTotals, packConfidenceTotals, readConfidenceTotals, WORLD_MEMORY_CONFIDENCE_CONTRIBUTION_TYPES, type ConfidenceEvidence, type ConfidenceTotals } from '../../../features/unified-memory/runtime/worldMemoryConfidence';
import { coldJson, PACK_REVISION_DETAILS, packNewsReceipt, registerColdText } from './storage/coldJson';
import { datasetOfSource, datasetVersionSources, datasetVersionTargets, foldDatasetVersions, type DatasetVersionTarget } from './storage/datasetVersionSupport';
import { stagingDictionaries } from './storage/stagingDictionary';
import { takeWriteLockFirst } from '../../workspace/server/writeTransactions';
import { sourceObjectChanges, type GroupChange } from './confidence/sourceRefresh';
import { isPlainStartingConfidence, STARTING_CONFIDENCE_TYPE, startingContribution, startingContributionTarget, type StartingConfidenceRow } from './confidence/startingConfidence';
import { canonicalNewsArticleIdentity, isAggregatorWrapperUrl, isSpecificNewsHeadline, canonicalNewsStoryIdentity, canonicalNewsStoryLabel, normalizeCanonicalNewsPublisher, normalizeCanonicalNewsStoryKey, normalizeCanonicalNewsText, normalizeCanonicalNewsUrl } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsIdentity';
import { checkNewSituationMarks } from '../../../features/world-map/server/situationDecisions';
import { WORLD_VIEW_ANCESTORS, worldViewRevisionText } from '../../../shared/worldViewRevision';
import { resolveNewsPublisher } from '../../../features/global-feed/runtime/sources-review/newsPublisher';
import { resolveArticleSourceRatings } from '../../../features/global-feed/runtime/sources-review/newsSourceCatalog';
import { normalizeCanonicalNewsFeedTopic } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsFeedTopic';
import { decodeCanonicalNewsQueueCursor, encodeCanonicalNewsQueueCursor, normalizeCanonicalNewsQueueSort } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsQueueCursor';
import { decodeCanonicalNewsRevisionCursor, encodeCanonicalNewsRevisionCursor } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsRevisionCursor';
import { selectCanonicalNewsStoryAuthority } from '../../../features/global-feed/runtime/canonical-news/canonicalNewsStoryAuthority';
import { resolveCanonicalNewsReviewIdentity } from '../../../features/global-feed/runtime/sources-review/operatorIdentity';
import {
  ARTICLE_TOPIC_VERSION,
  articleTopicKnowledgeSlugs,
  classifyArticleTopics,
  isCurrentArticleTopicResult,
  type ArticleTopicResult,
} from '../../../features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import {
  buildCanonicalNewsProjectionBlueprint,
  canonicalNewsArticleObjectKey,
  describeCanonicalNewsProjectionObjectRecord,
  describeCanonicalNewsProjectionRelationRecord,
  type CanonicalNewsExistingProjection,
} from '../../../features/global-feed/runtime/canonical-news/canonicalNewsProjectionBlueprint';
import {
  createCanonicalNewsV5CorrectionPlan,
  type CanonicalNewsV5CorrectionPlan,
  type CanonicalNewsV5CorrectionProjectionState,
  type CanonicalNewsV5CorrectionRecord,
} from '../../../features/global-feed/runtime/canonical-news/canonicalNewsV5CorrectionPlan';
import type { CanonicalNewsProjectionReviewStatus, CanonicalNewsProjectionStatus } from '../../../types/canonicalNews';
import {
  appendWorldMemoryObjectReadPolicy,
  appendWorldMemoryRelationReadPolicy,
  appendWorldMemorySourceReadPolicy,
  worldMemoryObjectSourceLivenessSql, strictDeskSourceSql, unavailableModelSource, researchInputsSql, predictionAudienceSql, type MemoryModelAudience,
} from './worldMemoryReadPolicySql';
import { pushWorldMemoryLikeQuery } from '../../../utils/worldMemoryLikeQuery';
import { type WorldMemoryOpenTimings } from './worldMemoryReadTimings';
import { readSharedArticleLinks, type StoryRef } from './articleLinks';
import { nameSpellingVariants, sameNameSpelling } from '../../../shared/spellingVariants';
import type {
  WorldMemoryBundle,
  WorldMemoryChunk,
  WorldMemoryDataset,
  WorldMemoryEdge,
  WorldMemoryEmbeddingMethod,
  WorldMemoryInboxImportResult,
  WorldMemoryIngestRequest,
  WorldMemoryIngestResult,
  WorldMemoryInputChunk,
  WorldMemoryObject,
  WorldMemoryObjectKind,
  WorldMemoryRelation,
  WorldMemoryAnalysisArtifact,
  LegacyEntityMigrationReport,
  WorldMemoryNode,
  WorldMemorySensitivity,
  WorldMemorySource,
  WorldMemoryStoragePreparation,
  WorldMemoryStatus,
  WorldMemoryVectorStatus,
  WorldMemoryIngressEnvelopeV2,
  WorldMemoryIngressReceipt,
  WorldMemoryIngressResponseV2,
  WorldMemoryDeliveryIdentity,
  WorldMemoryIngressOutcome,
  WorldMemoryPromotionBatchRequest,
  WorldMemoryPromotionBatchResult,
  WorldMemoryRelationCandidate,
  WorldMemoryWriteEffectCounts,
  WorldMemoryConfidenceContribution,
  WorldMemoryConfidenceContributionInput,
  WorldMemoryConfidenceMode,
  WorldMemoryConfidenceScorecard,
  WorldMemoryConfidenceTargetType,
  WorldMemoryIdentityCandidate,
  WorldMemoryIdentityCandidatePage,
  NeuralAnalysisReportV2,
} from '../../../types/worldMemory';
import { CANONICAL_NEWS_APPROVAL_EFFECT, isCanonicalNewsProjectionDecision, type CanonicalNewsArticle, type CanonicalNewsArticleRevision, type CanonicalNewsAutomaticReconciliationResult, type CanonicalNewsIngestResult, type CanonicalNewsListResult, type CanonicalNewsObservation, type CanonicalNewsObservationInput, type CanonicalNewsProjectionDetail, type CanonicalNewsProjectionEvent, type CanonicalNewsProjectionQueueItem, type CanonicalNewsProjectionQueuePage, type CanonicalNewsProjectionQueueSummary, type CanonicalNewsProjectionReceipt, type CanonicalNewsProjectionReviewInput, type CanonicalNewsProjectionReviewResult, type CanonicalNewsPromotionResult, type CanonicalNewsQueueSort, type CanonicalNewsRelatedStory, type CanonicalNewsStory, type CanonicalNewsTopicBackfillResult } from '../../../types/canonicalNews';

type Sqlite = Database.Database;
const require = createRequire(path.join(process.cwd(), 'package.json'));

export interface StoredSwarmManifestSummary {
  id: string;
  name: string;
  description: string;
  latestVersionId: string | null;
  latestVersion: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface StoredSwarmManifestVersion {
  id: string;
  manifestId: string;
  version: number;
  manifestHash: string;
  schemaVersion: string;
  status: string;
  manifest: SwarmManifest;
  validation: SwarmValidationResult;
  createdBy: string;
  createdAt: string;
}

export interface SwarmActiveSelection {
  selectionKey: string;
  manifestId: string;
  versionId: string;
  manifestHash: string;
  updatedAt: string;
}

export interface FrozenRunSwarmManifest {
  runId: string;
  manifestId: string;
  versionId: string;
  version: number;
  manifestHash: string;
  manifest: SwarmManifest;
  validation: SwarmValidationResult;
  runOverrides: FrozenSwarmRunOverrides;
  compilation: SwarmCompilationResult;
  compilationHash: string;
  frozenAt: string;
}

export interface FrozenSwarmRunOverrides extends SwarmRunOverrides {
  budget: Partial<SwarmManifest['budget']>;
}

const DEFAULT_BUDGET: IntelBudgetLedger = {
  tokenBudget: 80_000,
  searchBudget: 30,
  dollarBudgetUsd: 15,
  wallClockSec: 3_600,
  browserSec: 1_200,
  modelCallBudget: 50,
  toolCallBudget: 100,
  tokensUsed: 0,
  searchesUsed: 0,
  dollarsUsedUsd: 0,
  wallClockUsedSec: 0,
  browserUsedSec: 0,
  modelCalls: 0,
  toolCalls: 0,
};

const ALLOWED_FIRST_RELEASE_CAPABILITIES = new Set([
  'public_read',
  'authenticated_read',
  'provider_prompt_send',
  'media_capture',
]);

const ZERO_BUDGET_AMOUNT: Required<IntelBudgetAmount> = {
  tokens: 0,
  searches: 0,
  dollarsUsd: 0,
  wallClockSec: 0,
  browserSec: 0,
  modelCalls: 0,
  toolCalls: 0,
};

/** BINARY-collation order for the strings these tables hold (what SQLite's default ORDER BY on TEXT gives). */
function byText(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function nowIso() {
  return new Date().toISOString();
}

const WORLD_MEMORY_INGRESS_PROCESSING_LEASE_MS = 30_000;
const RETIRED_LEGACY_ALCO_MEMORY_ID = 'v4_memory_legacy_alco_seed';
const RETIRED_LEGACY_ALCO_SOURCE_ID = `wm_agent_${RETIRED_LEGACY_ALCO_MEMORY_ID}`;

/** A version-7 UUID: the time first, so a table keyed by it grows at one end. Random keys put every new audit, decision and
 * event row on a page of its own (30 Nov 2026: about a tenth of the pages one article changed). */
function id(prefix: string) {
  const bytes = crypto.randomBytes(16), at = Date.now();
  bytes.writeUIntBE(at, 0, 6);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${prefix}_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function stringify(value: unknown) {
  return JSON.stringify(value ?? null);
}

function rowToSwarmManifestSummary(row: any): StoredSwarmManifestSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    latestVersionId: row.latest_version_id || null,
    latestVersion: Number(row.latest_version || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at || null,
  };
}

function rowToSwarmManifestVersion(row: any): StoredSwarmManifestVersion {
  return {
    id: row.id,
    manifestId: row.manifest_id,
    version: Number(row.version),
    manifestHash: row.manifest_hash,
    schemaVersion: row.schema_version,
    status: row.status,
    manifest: parseJson(row.manifest_json, null as unknown as SwarmManifest),
    validation: parseJson(row.validation_json, {
      valid: false,
      errors: [],
      warnings: [],
      topologicalOrder: [],
      executionLayers: [],
      reachableNodeIds: [],
    }),
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

function rowToSwarmSelection(row: any): SwarmActiveSelection {
  return {
    selectionKey: row.selection_key,
    manifestId: row.manifest_id,
    versionId: row.version_id,
    manifestHash: row.manifest_hash,
    updatedAt: row.updated_at,
  };
}

function rowToFrozenRunSwarm(row: any): FrozenRunSwarmManifest {
  const compilation = parseJson(row.compilation_json, null as unknown as SwarmCompilationResult);
  return {
    runId: row.run_id,
    manifestId: row.manifest_id,
    versionId: row.version_id,
    version: Number(row.version),
    manifestHash: row.manifest_hash,
    manifest: parseJson(row.manifest_json, null as unknown as SwarmManifest),
    validation: parseJson(row.validation_json, {
      valid: false,
      errors: [],
      warnings: [],
      topologicalOrder: [],
      executionLayers: [],
      reachableNodeIds: [],
    }),
    runOverrides: parseJson(row.run_overrides_json, { disabledNodeIds: [], budget: {} }),
    compilation,
    compilationHash: row.compilation_hash || (compilation ? sha256(compilation) : ''),
    frozenAt: row.frozen_at,
  };
}

function sha256(value: unknown) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : stringify(value)).digest('hex');
}

const SWARM_MODEL_PROFILES = new Set<SwarmModelProfile>([
  'fast',
  'balanced',
  'deep_reasoning',
  'long_context',
  'vision',
  'code',
  'private_local',
]);

const SWARM_MODEL_PROFILE_ALIASES: Readonly<Record<string, SwarmModelProfile>> = {
  'deep-reasoning': 'deep_reasoning',
  'long-context': 'long_context',
  'private-local': 'private_local',
};

const SWARM_BUDGET_OVERRIDE_KEYS = new Set<keyof SwarmManifest['budget']>([
  'tokenBudget',
  'searchBudget',
  'dollarBudgetUsd',
  'wallClockSec',
  'browserSec',
  'modelCallBudget',
  'toolCallBudget',
  'maxConcurrency',
  'maxAgentInstances',
  'maxGraphDepth',
  'maxRetries',
]);

function normalizeSwarmRunOverrides(
  runOverrides: unknown,
  budgetOverrides: unknown,
  manifest: SwarmManifest,
): FrozenSwarmRunOverrides {
  const raw = runOverrides && typeof runOverrides === 'object' && !Array.isArray(runOverrides)
    ? runOverrides as Record<string, unknown>
    : {};
  if (runOverrides !== undefined && runOverrides !== null && raw !== runOverrides) {
    throw Object.assign(new Error('Swarm run overrides must be an object.'), { statusCode: 400 });
  }
  const unknownOverrideKeys = Object.keys(raw).filter((key) => !['disabledNodeIds', 'browserEnabled', 'defaultModelProfile'].includes(key));
  if (unknownOverrideKeys.length) {
    throw Object.assign(new Error(`Unsupported Swarm run override(s): ${unknownOverrideKeys.join(', ')}.`), { statusCode: 400 });
  }
  const disabledNodeIds = raw.disabledNodeIds === undefined
    ? []
    : Array.isArray(raw.disabledNodeIds)
      ? [...new Set(raw.disabledNodeIds.map((value) => String(value || '').trim()).filter(Boolean))].slice(0, 100)
      : (() => { throw Object.assign(new Error('disabledNodeIds must be an array.'), { statusCode: 400 }); })();
  const knownNodeIds = new Set(manifest.nodes.map((node) => node.id));
  const unknownNodeIds = disabledNodeIds.filter((nodeId) => !knownNodeIds.has(nodeId));
  if (unknownNodeIds.length) {
    throw Object.assign(new Error(`Unknown disabled Swarm node(s): ${unknownNodeIds.join(', ')}.`), { statusCode: 400 });
  }
  const normalized: FrozenSwarmRunOverrides = { disabledNodeIds, budget: {} };
  if (raw.browserEnabled !== undefined) {
    if (typeof raw.browserEnabled !== 'boolean') throw Object.assign(new Error('browserEnabled must be boolean.'), { statusCode: 400 });
    normalized.browserEnabled = raw.browserEnabled;
  }
  if (raw.defaultModelProfile !== undefined) {
    const requested = String(raw.defaultModelProfile || '').trim();
    const profile = SWARM_MODEL_PROFILE_ALIASES[requested] || requested as SwarmModelProfile;
    if (!SWARM_MODEL_PROFILES.has(profile)) throw Object.assign(new Error(`Unsupported Swarm model profile: ${requested}.`), { statusCode: 400 });
    normalized.defaultModelProfile = profile;
  }
  if (budgetOverrides !== undefined && budgetOverrides !== null) {
    if (typeof budgetOverrides !== 'object' || Array.isArray(budgetOverrides)) {
      throw Object.assign(new Error('Swarm budget overrides must be an object.'), { statusCode: 400 });
    }
    for (const [key, value] of Object.entries(budgetOverrides as Record<string, unknown>)) {
      if (!SWARM_BUDGET_OVERRIDE_KEYS.has(key as keyof SwarmManifest['budget'])) {
        throw Object.assign(new Error(`Unsupported Swarm budget override: ${key}.`), { statusCode: 400 });
      }
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw Object.assign(new Error(`Invalid Swarm budget override: ${key}.`), { statusCode: 400 });
      }
      (normalized.budget as Record<string, number>)[key] = value;
    }
  }
  return normalized;
}

function assertSwarmCompilationBoundary(
  version: StoredSwarmManifestVersion,
  compilation: SwarmCompilationResult,
): void {
  if (compilation.manifestId !== version.manifestId || compilation.manifestVersion !== version.version) {
    throw Object.assign(new Error('Compiled Swarm identity does not match the selected immutable version.'), { statusCode: 409 });
  }
  const nodes = new Set(compilation.executionGraph.nodes.map((node) => node.nodeId));
  const entries = compilation.executionGraph.entryNodeIds;
  const terminals = compilation.executionGraph.terminalNodeIds;
  if (!entries.length || !terminals.length || entries.some((nodeId) => !nodes.has(nodeId)) || terminals.some((nodeId) => !nodes.has(nodeId))) {
    throw Object.assign(new Error('Swarm run overrides disable a required entry or terminal node.'), { statusCode: 422 });
  }
  const outgoing = new Map<string, string[]>();
  for (const edge of compilation.executionGraph.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
    const targets = outgoing.get(edge.source) || [];
    targets.push(edge.target);
    outgoing.set(edge.source, targets);
  }
  const reachable = new Set<string>();
  const queue = [...entries];
  while (queue.length) {
    const nodeId = queue.shift()!;
    if (reachable.has(nodeId)) continue;
    reachable.add(nodeId);
    queue.push(...(outgoing.get(nodeId) || []));
  }
  const unreachableTerminals = terminals.filter((nodeId) => !reachable.has(nodeId));
  if (unreachableTerminals.length) {
    throw Object.assign(new Error(`Swarm run overrides disconnect terminal node(s): ${unreachableTerminals.join(', ')}.`), { statusCode: 422 });
  }
  const taskIds = new Set(compilation.tasks.map((task) => task.id));
  const missingDependencies = compilation.tasks.flatMap((task) => task.dependencies.filter((dependency) => !taskIds.has(dependency)));
  if (missingDependencies.length) {
    throw Object.assign(new Error(`Compiled Swarm references disabled task dependencies: ${[...new Set(missingDependencies)].join(', ')}.`), { statusCode: 422 });
  }
}

function normalizeBudget(input?: Partial<IntelBudgetLedger>): IntelBudgetLedger {
  return {
    ...DEFAULT_BUDGET,
    ...(input || {}),
    tokenBudget: Math.max(0, Number(input?.tokenBudget ?? DEFAULT_BUDGET.tokenBudget)),
    searchBudget: Math.max(0, Number(input?.searchBudget ?? DEFAULT_BUDGET.searchBudget)),
    dollarBudgetUsd: Math.max(0, Number(input?.dollarBudgetUsd ?? DEFAULT_BUDGET.dollarBudgetUsd)),
    wallClockSec: Math.max(0, Number(input?.wallClockSec ?? DEFAULT_BUDGET.wallClockSec)),
    browserSec: Math.max(0, Number(input?.browserSec ?? DEFAULT_BUDGET.browserSec)),
    modelCallBudget: Math.max(0, Number(input?.modelCallBudget ?? DEFAULT_BUDGET.modelCallBudget)),
    toolCallBudget: Math.max(0, Number(input?.toolCallBudget ?? DEFAULT_BUDGET.toolCallBudget)),
  };
}

function normalizeBudgetAmount(input?: IntelBudgetAmount): Required<IntelBudgetAmount> {
  return {
    tokens: Math.max(0, Number(input?.tokens || 0)),
    searches: Math.max(0, Number(input?.searches || 0)),
    dollarsUsd: Math.max(0, Number(input?.dollarsUsd || 0)),
    wallClockSec: Math.max(0, Number(input?.wallClockSec || 0)),
    browserSec: Math.max(0, Number(input?.browserSec || 0)),
    modelCalls: Math.max(0, Number(input?.modelCalls || 0)),
    toolCalls: Math.max(0, Number(input?.toolCalls || 0)),
  };
}

function validatePlanTaskDag(tasks: InvestigationPlan['tasks']) {
  const ids = new Set<string>();
  tasks.forEach((task) => {
    if (!task.id || ids.has(task.id)) throw Object.assign(new Error(`Plan task IDs must be present and unique (${task.id || 'missing'}).`), { statusCode: 400 });
    ids.add(task.id);
  });
  tasks.forEach((task) => (task.dependencies || []).forEach((dependency) => {
    if (!ids.has(dependency)) throw Object.assign(new Error(`Plan task ${task.id} depends on unknown task ${dependency}.`), { statusCode: 400 });
    if (dependency === task.id) throw Object.assign(new Error(`Plan task ${task.id} cannot depend on itself.`), { statusCode: 400 });
  }));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visit = (taskId: string) => {
    if (visiting.has(taskId)) throw Object.assign(new Error(`Plan dependency cycle detected at ${taskId}.`), { statusCode: 400 });
    if (visited.has(taskId)) return;
    visiting.add(taskId);
    (byId.get(taskId)?.dependencies || []).forEach(visit);
    visiting.delete(taskId);
    visited.add(taskId);
  };
  tasks.forEach((task) => visit(task.id));
}

function rowToRun(row: any): IntelRun {
  return {
    id: row.id,
    sessionId: row.session_id || null,
    scope: row.scope,
    title: row.title,
    objective: row.objective,
    mode: row.mode,
    status: row.status,
    controlDirective: row.control_directive || 'run',
    modelRoute: row.model_route,
    modelSnapshot: parseJson(row.model_snapshot_json, null),
    activeStage: row.active_stage,
    planVersion: row.plan_version,
    executedPlanVersion: row.executed_plan_version ?? null,
    acceptedPlanHash: row.accepted_plan_hash || null,
    selectedAgents: parseJson(row.selected_agents_json, []),
    selectedSkillVersions: parseJson(row.selected_skill_versions_json, []),
    budget: parseJson(row.budget_json, DEFAULT_BUDGET),
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
  };
}

function rowToStage(row: any): IntelStage {
  return {
    id: row.stage_id,
    runId: row.run_id,
    label: row.label,
    objective: row.objective,
    status: row.status,
    dependencies: parseJson(row.dependencies_json, []),
    parallel: Boolean(row.parallel),
    completionCriteria: parseJson(row.completion_criteria_json, []),
    checkpointId: row.checkpoint_id || null,
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
  };
}

function rowToTask(row: any): IntelTask {
  return {
    id: row.id,
    runId: row.run_id,
    branchId: row.branch_id,
    stageId: row.stage_id,
    agentName: row.agent_name,
    objective: row.objective,
    evidenceGap: row.evidence_gap,
    expectedArtifact: row.expected_artifact,
    allowedTools: parseJson(row.allowed_tools_json, []),
    modelClass: row.model_class,
    budgets: parseJson(row.budgets_json, {} as IntelBudget),
    dependencies: parseJson(row.dependencies_json, []),
    stopConditions: parseJson(row.stop_conditions_json, []),
    status: row.status,
    priority: row.priority,
    idempotencyKey: row.idempotency_key,
    attempt: row.attempt,
    maxAttempts: row.max_attempts,
    leaseOwner: row.lease_owner || null,
    leaseToken: row.lease_token || null,
    heartbeatAt: row.heartbeat_at || null,
    leaseExpiresAt: row.lease_expires_at || null,
    failure: parseJson(row.failure_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToEvent(row: any): IntelRunEvent {
  return {
    id: row.id,
    runId: row.run_id,
    sequence: row.sequence,
    type: row.type,
    source: row.source,
    content: row.content,
    payload: parseJson(row.payload_json, undefined),
    createdAt: row.created_at,
  };
}

function rowToArtifact(row: any): RunArtifact {
  return {
    id: row.id,
    runId: row.run_id,
    taskId: row.task_id || null,
    kind: row.kind,
    title: row.title,
    summary: row.summary || '',
    payload: parseJson(row.payload_json, null),
    citations: parseJson(row.citations_json, []),
    sourceRefs: parseJson(row.source_refs_json, []),
    contentHash: row.content_hash,
    sensitivity: row.sensitivity,
    createdAt: row.created_at,
  };
}

function rowToCheckpoint(row: any): IntelCheckpoint {
  const state = parseJson<any>(row.state_json, {});
  return {
    id: row.id,
    runId: row.run_id,
    stageId: row.stage_id,
    sequence: row.sequence,
    blackboard: state.blackboard,
    meaningState: state.meaningState,
    jepaState: state.jepaState,
    budget: state.budget || DEFAULT_BUDGET,
    browserState: state.browserState,
    providerState: state.providerState,
    createdAt: row.created_at,
  };
}

function rowToBudgetReservation(row: any): BudgetReservation {
  return {
    id: row.id,
    runId: row.run_id,
    taskId: row.task_id || null,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    requested: {
      tokens: Number(row.tokens || 0),
      searches: Number(row.searches || 0),
      dollarsUsd: Number(row.dollars_usd || 0),
      wallClockSec: Number(row.wall_clock_sec || 0),
      browserSec: Number(row.browser_sec || 0),
      modelCalls: Number(row.model_calls || 0),
      toolCalls: Number(row.tool_calls || 0),
    },
    actual: parseJson(row.actual_json, null),
    createdAt: row.created_at,
    settledAt: row.settled_at || null,
  };
}

function rowToPlan(row: any): InvestigationPlan {
  return parseJson(row.plan_json, null as unknown as InvestigationPlan);
}

function rowToBenchmark(row: any): ModelBenchmarkRecord {
  return {
    route: row.route,
    provider: row.provider,
    model: row.model,
    displayName: row.display_name,
    artificialAnalysisAlias: row.aa_alias || null,
    intelligenceIndexEdition: row.index_edition || null,
    intelligenceScore: row.intelligence_score == null ? null : Number(row.intelligence_score),
    sourceUrl: row.source_url || null,
    retrievedAt: row.retrieved_at || null,
    verification: row.verification,
    configLabel: row.config_label || null,
    manuallyOverridden: Boolean(row.manually_overridden),
    overrideReason: row.override_reason || null,
    updatedAt: row.updated_at,
  };
}

function rowToProfile(row: any): BrowserAccountProfile {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    profileDirectory: row.profile_directory,
    allowedOrigins: parseJson(row.allowed_origins_json, []),
    capabilities: parseJson(row.capabilities_json, []),
    status: row.status,
    concurrencyLimit: row.concurrency_limit,
    leaseOwner: row.lease_owner || null,
    leaseToken: row.lease_token || null,
    leaseExpiresAt: row.lease_expires_at || null,
    lastHealthCheckAt: row.last_health_check_at || null,
    lastError: row.last_error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToCognitiveStateJob(row: any): CognitiveStateJob {
  return {
    id: row.id,
    runId: row.run_id,
    eventId: row.event_id || null,
    stage: row.stage,
    status: row.status,
    priority: Number(row.priority || 0),
    payload: parseJson(row.payload_json, {}),
    result: parseJson(row.result_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToV4SupervisorSnapshot(row: any): CognitiveSupervisorSnapshot {
  return parseJson(row.payload_json, null as unknown as CognitiveSupervisorSnapshot);
}

function rowToV4Comparison(row: any): V4ComparisonRun {
  return parseJson(row.payload_json, null as unknown as V4ComparisonRun);
}

function rowToBenchmarkCase(row: any): BenchmarkCase {
  const payload = parseJson(row.payload_json, {});
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    source: (payload as BenchmarkCase).source || 'manual',
    input: (payload as BenchmarkCase).input,
    expected: (payload as BenchmarkCase).expected || {},
    tags: Array.isArray((payload as BenchmarkCase).tags) ? (payload as BenchmarkCase).tags : [],
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToBenchmarkResult(row: any): BenchmarkResult {
  return parseJson(row.payload_json, null as unknown as BenchmarkResult);
}

function canonicalNewsArticleTopics(
  candidates: unknown[],
  input: { title: string; snippet: string },
): ArticleTopicResult {
  const valid = candidates.filter(isCurrentArticleTopicResult);
  if (!valid.length) return classifyArticleTopics(input);
  return valid.reduce((best, candidate) => {
    const score = (result: ArticleTopicResult) => (
      result.displayCoverage * 100
      + result.assignments.filter((assignment) => assignment.evidenceStrength === 'very-high').length * 4
      + result.assignments.filter((assignment) => assignment.evidenceStrength === 'high').length * 2
      + (result.classificationStatus === 'ready' ? 1 : 0)
    );
    return score(candidate) > score(best) ? candidate : best;
  });
}

/** Current-revision projections that automatic delivery still has to review or promote. */
/** A Memory Review search reports at most this many matches (shown as "1,000+"). */
const CANONICAL_NEWS_QUEUE_SEARCH_COUNT_LIMIT = 1000;
const KEEP_CONFIDENCE_TOTALS_AT = 8;
const CANONICAL_NEWS_RECONCILE_WHERE = `projection.revision_id = article.current_revision_id
      AND projection.review_status <> 'rejected'
      AND (
        (projection.status = 'pending' AND projection.review_status = 'pending')
        OR (
          projection.status = 'failed'
          AND projection.reviewed_by = 'server-policy:canonical-news-auto-project-v1'
        )
        OR (projection.status = 'projected' AND projection.promotion_batch_id IS NULL)
      )`;

// Only the validated archive path and verified ingress can supply these identities.
const registerDossierArchive = Object.freeze({clientSubmission:true});
const verifiedIngress = Symbol('verified Memory ingress');

/** An empty value in an upsert's metadata normally keeps the stored value, so a partial update never wipes a field. An
 * owner that keeps a list in a field names it here when an empty list must replace the stored one (an investigation
 * whose last item was removed: 18 Dec 2026, the item stayed listed). */
export type WorldMemoryObjectUpsertOptions = { replaceEmptyLists?: readonly string[]; newOperatorRecord?: boolean };
// Private identity, never a serializable approval flag from an ingress envelope.
const lensWrites=new WeakSet<WorldMemoryIngressEnvelopeV2>();
const registerOriginal = Object.freeze({clientSubmission:false});
export class IntelRuntimeStore {
  readonly path: string;
  readonly feedRetention: FeedRetention;
  private db: Sqlite;
  private events = (() => {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    return emitter;
  })();
  private worldMemoryVectorStatus: WorldMemoryVectorStatus = {
    sqliteVecAvailable: false,
    sqliteVecVersion: null,
    embeddingDimensions: WORLD_MEMORY_EMBEDDING_DIMENSIONS,
    indexName: 'intel_world_memory_vec_chunks',
    fallbackReason: 'Legacy vector index is absent. Canonical meaning search uses its versioned index.',
  };
  private worldMemoryKey: Buffer | null = null;
  private worldMemoryKeySource: WorldMemoryStatus['keySource'] = 'unavailable';
  private worldMemoryRoot = '';
  private worldMemoryRecallRevision = 0;
  private lastOpenTimings: WorldMemoryOpenTimings | null = null;

  constructor(dbPath = workspaceStore.path) {
    this.path = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    const started = Date.now();
    const timings: Partial<WorldMemoryOpenTimings> = {};
    const stage = (name: keyof Omit<WorldMemoryOpenTimings, 'totalMs'>, fn: () => void) => {
      const t0 = Date.now();
      fn();
      timings[name] = Date.now() - t0;
    };
    // The app has one connection to its database on this thread (30 Nov 2026). Two of them emptied each other's page cache
    // on every commit, so an idle app collecting news re-read the same pages from disk all day.
    this.sharedConnection = dbPath === workspaceStore.path;
    this.db = this.sharedConnection ? getWorkspaceDb() : takeWriteLockFirst(new Database(dbPath));
    stage('pragmaMs', () => {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('busy_timeout = 5000');
      // What a row held before a change or a delete is overwritten inside its page, with no extra reads or writes, so words
      // that were deleted forever do not stay in the file (owner, 23 Dec 2026).
      this.db.pragma('secure_delete = FAST');
    });
    this.initializeWorldMemoryStorage(dbPath);
    registerWorldMemoryChunkText(this.db, () => this.worldMemoryKey);
    registerColdText(this.db);
    // The retired 384d lane is opened only for a database that already owns
    // it. Existing tables stay readable for legacy recovery and withdrawal.
    stage('vecMs', () => {
      if (this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='intel_world_memory_vec_chunks'").get()) {
        this.tryLoadWorldMemoryVectorExtension();
      }
    });
    stage('schemaMs', () => this.initializeSchema());
    this.feedRetention = new FeedRetention(this.db,this);
    stage('migrateMs', () => {
      runIntelRuntimeMigrations(this.db, dbPath);
      protectPersonalMarkets(this.db);
      if(!this.maintenanceMarker('priorAlertReasonsV1'))this.db.transaction(()=>{
        const count=protectPriorAlertReasons(this.db,(id,namespace)=>{
          const row=this.sourcePayloads.find(id,namespace);
          return row?JSON.parse(this.sourcePayloads.text(row)):null;
        });
        this.setMaintenanceMarker('priorAlertReasonsV1',String(count));
      })();
      this.retirePlaintextChunkPreviews();
      this.refreshWorldMemoryHierarchyOnOpen();
      // Here, before a window shows a screen: on a large store without these indexes (a restored or an older one) the
      // first attention list built them on this thread, and everything stopped for 38 s (24 Dec 2026).
      this.prepareReview();
    });
    stage('seedMs', () => {
      this.seedCuratedBenchmarks();
      this.seedSourceAtlasDefaults();
      this.retireLegacyAlcoMemorySeed();
    });
    stage('mirrorMs', () => this.mirrorExistingAgentMemoriesToWorldMemory());
    // Identity is resolved on anchored writes or reviewed decisions, never by
    // a startup name scan. Preserve the historical timing field for readers.
    timings.reconcileMs=0;
    stage('leasesMs', () => {
      this.reclaimExpiredLeases();
      this.markInterruptedRunsRecovering();
    });
    this.lastOpenTimings = {
      pragmaMs: timings.pragmaMs || 0,
      vecMs: timings.vecMs || 0,
      schemaMs: timings.schemaMs || 0,
      migrateMs: timings.migrateMs || 0,
      seedMs: timings.seedMs || 0,
      mirrorMs: timings.mirrorMs || 0,
      reconcileMs: timings.reconcileMs || 0,
      leasesMs: timings.leasesMs || 0,
      totalMs: Date.now() - started,
    };
  }

  readOpenTimings() {
    return this.lastOpenTimings;
  }

  consumeOpenTimings() {
    const timings = this.lastOpenTimings;
    this.lastOpenTimings = null;
    return timings;
  }

  close() {
    this.readDisposers.forEach((dispose) => dispose());
    this.readDisposers.clear();
    // The workspace owner closes the shared connection.
    if (!this.sharedConnection) this.db.close();
  }
  private readonly sharedConnection: boolean;

  private readDisposers = new Set<() => void>();
  registerReadDisposer(dispose: () => void) { this.readDisposers.add(dispose); }

  getWorldMemoryStorageInfo() {
    return { storageRoot: this.worldMemoryRoot, encryptionState: this.worldMemoryKey ? 'encrypted' as const : 'plaintext' as const,
      keySource: this.worldMemoryKeySource, vector: this.worldMemoryVectorStatus };
  }

  /** Internal worker bootstrap only; never returned by an HTTP route. Recall
   * needs the same decryption key/backend as the writer, but never migrations. */
  worldMemoryRecallReaderContext() {
    return { key: this.worldMemoryKey ? Buffer.from(this.worldMemoryKey) : null, vector: { ...this.worldMemoryVectorStatus } };
  }

  /** Read workers derive chunk text and previews with the writer's key (F-085). */
  configureWorldMemoryTextReader(key: Buffer | null) {
    if (key && this.worldMemoryKey?.equals(key)) return;
    this.worldMemoryKey = key ? Buffer.from(key) : null;
  }

  /** F-085: encrypted chunks no longer keep a plaintext 240-character preview. Clear it
   * only where the current key reads the ciphertext, so nothing becomes unreadable;
   * undecryptable rows keep their preview and are counted. Bounded per open and
   * idempotent; secure_delete zeroes the replaced cell content. */
  private retirePlaintextChunkPreviews(limit = 50_000) {
    this.lastPreviewRetirement = { cleared: 0, undecryptable: 0 };
    if (!this.worldMemoryKey) return;
    const rows = this.db.prepare("SELECT id, content_text, content_ciphertext, content_iv, content_tag FROM intel_world_memory_chunks WHERE content_ciphertext IS NOT NULL AND preview <> '' LIMIT ?").all(limit) as any[];
    if (!rows.length) return;
    const clear = this.db.prepare("UPDATE intel_world_memory_chunks SET preview = '' WHERE id = ?");
    const secureDelete = this.db.pragma('secure_delete', { simple: true });
    this.db.pragma('secure_delete = ON');
    try {
      this.db.transaction(() => {
        for (const row of rows) {
          if (readWorldMemoryChunkText(this.worldMemoryKey, row) == null) { this.lastPreviewRetirement.undecryptable += 1; continue; }
          clear.run(row.id);
          this.lastPreviewRetirement.cleared += 1;
        }
      })();
    } finally {
      this.db.pragma(`secure_delete = ${Number(secureDelete) === 2 ? 'FAST' : Number(secureDelete) ? 'ON' : 'OFF'}`);
    }
    // Earlier WAL frames still hold the old page images; checkpoint them away.
    if (this.lastPreviewRetirement.cleared) this.db.pragma('wal_checkpoint(TRUNCATE)');
  }
  lastPreviewRetirement = { cleared: 0, undecryptable: 0 };
  /** One article's chain of writes as one commit (30 Nov 2026): admission, review, delivery and promotion were about ten,
   * and each wrote the same changed pages to the log again. Each step keeps its own savepoint, so a step that fails still
   * undoes only itself. When the storage itself refuses the commit (a full disk), the chain runs again step by step, so
   * the failure is recorded as it always was. */
  inOneCommit<T>(work: () => T): T {
    if (this.db.inTransaction) return work();
    try { return this.db.transaction(work)(); }
    catch (error) {
      if (!/^SQLITE_(FULL|IOERR|CANTOPEN|READONLY|NOMEM)|no transaction is active/.test(String((error as { code?: string }).code || (error as Error).message))) throw error;
      return work();
    }
  }
  /** Turns this connection's automatic WAL checkpoint off while a worker connection checkpoints, so a request commit
   * cannot win the checkpoint lock and pay the whole post-install checkpoint on the main thread (measured on a scratch
   * APFS clone, 26 Nov 2026: 2.3 s in one commit for a 206 MB WAL). On restores SQLite's default of 1000 pages. */
  setAutomaticCheckpoint(enabled: boolean) {
    if (this.db.open) this.db.pragma(`wal_autocheckpoint = ${enabled && !this.checkpointsElsewhere ? 1000 : 0}`);
  }
  private checkpointsElsewhere = false;
  /** While a worker keeps the log short (walCheckpointLane.ts), no commit on this connection checkpoints. */
  checkpointElsewhere(on: boolean) {
    this.checkpointsElsewhere = on;
    this.setAutomaticCheckpoint(!on);
  }
  walFrames() { return walFrames(this.db); }

  configureWorldMemoryRecallReader(context: ReturnType<IntelRuntimeStore['worldMemoryRecallReaderContext']>) {
    if (context.vector.sqliteVecAvailable) {
      this.tryLoadWorldMemoryVectorExtension();
      if (!this.worldMemoryVectorStatus.sqliteVecAvailable || this.worldMemoryVectorStatus.sqliteVecVersion !== context.vector.sqliteVecVersion) {
        throw Object.assign(new Error('Recall reader could not load the configured vector backend. Retry the read.'), { statusCode: 503 });
      }
    }
    this.worldMemoryVectorStatus = { ...context.vector };
    this.worldMemoryKey = context.key ? Buffer.from(context.key) : null;
  }

  private initializeWorldMemoryStorage(dbPath: string) {
    this.worldMemoryRoot = process.env.GODS_EYE_WORLD_MEMORY_DIR
      || path.join(path.dirname(dbPath), 'world-memory');
    fs.mkdirSync(this.worldMemoryRoot, { recursive: true, mode: 0o700 });
    const envKey = process.env.GODS_EYE_WORLD_MEMORY_KEY || process.env.GODS_EYE_MEMORY_KEY || '';
    if (envKey.trim()) {
      this.worldMemoryKey = this.parseWorldMemoryKey(envKey.trim());
      this.worldMemoryKeySource = 'environment';
      return;
    }
    const keyPath = path.join(this.worldMemoryRoot, '.world-memory-key');
    try {
      if (fs.existsSync(keyPath)) {
        this.worldMemoryKey = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'base64');
      } else {
        this.worldMemoryKey = crypto.randomBytes(32);
        fs.writeFileSync(keyPath, this.worldMemoryKey.toString('base64'), { mode: 0o600 });
      }
      if (this.worldMemoryKey.length !== 32) this.worldMemoryKey = crypto.createHash('sha256').update(this.worldMemoryKey).digest();
      this.worldMemoryKeySource = 'generated_local_dev_key';
    } catch {
      this.worldMemoryKey = null;
      this.worldMemoryKeySource = 'unavailable';
    }
  }

  private parseWorldMemoryKey(value: string) {
    if (/^[a-f0-9]{64}$/i.test(value)) return Buffer.from(value, 'hex');
    try {
      const decoded = Buffer.from(value, 'base64');
      if (decoded.length === 32) return decoded;
    } catch {
      // fall through to passphrase derivation
    }
    return crypto.createHash('sha256').update(value).digest();
  }

  private tryLoadWorldMemoryVectorExtension() {
    try {
      const sqliteVec = require('sqlite-vec') as { load?: (db: Sqlite) => void };
      if (typeof sqliteVec.load !== 'function') throw new Error('sqlite-vec load() export unavailable');
      sqliteVec.load(this.db);
      const version = (this.db.prepare('SELECT vec_version() AS value').get() as any)?.value || null;
      this.worldMemoryVectorStatus = {
        sqliteVecAvailable: true,
        sqliteVecVersion: version,
        embeddingDimensions: WORLD_MEMORY_EMBEDDING_DIMENSIONS,
        indexName: 'intel_world_memory_vec_chunks',
        fallbackReason: null,
      };
    } catch (error) {
      this.worldMemoryVectorStatus = {
        sqliteVecAvailable: false,
        sqliteVecVersion: null,
        embeddingDimensions: WORLD_MEMORY_EMBEDDING_DIMENSIONS,
        indexName: 'intel_world_memory_vec_chunks',
        fallbackReason: error instanceof Error ? error.message : 'sqlite-vec failed to load',
      };
    }
  }

  private encryptWorldMemoryText(text: string) {
    if (!this.worldMemoryKey) {
      return { contentText: text, contentCiphertext: null, contentIv: null, contentTag: null, encryptionState: 'plaintext' as const };
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.worldMemoryKey, iv);
    const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      contentText: null,
      contentCiphertext: ciphertext.toString('base64'),
      contentIv: iv.toString('base64'),
      contentTag: tag.toString('base64'),
      encryptionState: 'encrypted' as const,
    };
  }

  private decryptWorldMemoryText(row: any) {
    if (row.content_text) return String(row.content_text);
    if (!row.content_ciphertext || !row.content_iv || !row.content_tag || !this.worldMemoryKey) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.worldMemoryKey, Buffer.from(row.content_iv, 'base64'));
    decipher.setAuthTag(Buffer.from(row.content_tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(row.content_ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  private initializeSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS intel_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        scope TEXT NOT NULL,
        title TEXT NOT NULL,
        objective TEXT NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        model_route TEXT NOT NULL,
        model_snapshot_json TEXT,
        active_stage TEXT NOT NULL,
        plan_version INTEGER NOT NULL DEFAULT 0,
        selected_agents_json TEXT NOT NULL DEFAULT '[]',
        selected_skill_versions_json TEXT NOT NULL DEFAULT '[]',
        budget_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_intel_runs_status ON intel_runs(status, updated_at);
      CREATE INDEX IF NOT EXISTS idx_intel_runs_session ON intel_runs(session_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS intel_swarm_manifests (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        latest_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT
      );
      CREATE TABLE IF NOT EXISTS intel_swarm_manifest_versions (
        id TEXT PRIMARY KEY,
        manifest_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        manifest_hash TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        status TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        validation_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (manifest_id, version),
        UNIQUE (manifest_id, manifest_hash),
        FOREIGN KEY (manifest_id) REFERENCES intel_swarm_manifests(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_intel_swarm_versions_manifest
        ON intel_swarm_manifest_versions(manifest_id, version DESC);
      CREATE TABLE IF NOT EXISTS intel_swarm_active_selections (
        selection_key TEXT PRIMARY KEY,
        manifest_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (manifest_id) REFERENCES intel_swarm_manifests(id) ON DELETE RESTRICT,
        FOREIGN KEY (version_id) REFERENCES intel_swarm_manifest_versions(id) ON DELETE RESTRICT
      );
      CREATE TABLE IF NOT EXISTS intel_run_swarm_snapshots (
        run_id TEXT PRIMARY KEY,
        manifest_id TEXT NOT NULL,
        version_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        manifest_hash TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        validation_json TEXT NOT NULL,
        run_overrides_json TEXT NOT NULL DEFAULT '{}',
        compilation_json TEXT NOT NULL DEFAULT '{}',
        compilation_hash TEXT NOT NULL DEFAULT '',
        frozen_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE,
        FOREIGN KEY (manifest_id) REFERENCES intel_swarm_manifests(id) ON DELETE RESTRICT,
        FOREIGN KEY (version_id) REFERENCES intel_swarm_manifest_versions(id) ON DELETE RESTRICT
      );
      CREATE TRIGGER IF NOT EXISTS intel_swarm_versions_immutable_update
      BEFORE UPDATE ON intel_swarm_manifest_versions
      BEGIN
        SELECT RAISE(ABORT, 'Swarm manifest versions are immutable');
      END;
      CREATE TRIGGER IF NOT EXISTS intel_swarm_versions_immutable_delete
      BEFORE DELETE ON intel_swarm_manifest_versions
      BEGIN
        SELECT RAISE(ABORT, 'Swarm manifest versions are immutable');
      END;
      CREATE TRIGGER IF NOT EXISTS intel_run_swarm_snapshots_immutable_update
      BEFORE UPDATE ON intel_run_swarm_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'Frozen Swarm run snapshots are immutable');
      END;

      CREATE TABLE IF NOT EXISTS intel_stages (
        run_id TEXT NOT NULL,
        stage_id TEXT NOT NULL,
        label TEXT NOT NULL,
        objective TEXT NOT NULL,
        status TEXT NOT NULL,
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        parallel INTEGER NOT NULL DEFAULT 0,
        completion_criteria_json TEXT NOT NULL DEFAULT '[]',
        checkpoint_id TEXT,
        started_at TEXT,
        completed_at TEXT,
        PRIMARY KEY (run_id, stage_id),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_tasks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        stage_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        objective TEXT NOT NULL,
        evidence_gap TEXT NOT NULL,
        expected_artifact TEXT NOT NULL,
        allowed_tools_json TEXT NOT NULL DEFAULT '[]',
        model_class TEXT NOT NULL,
        budgets_json TEXT NOT NULL,
        dependencies_json TEXT NOT NULL DEFAULT '[]',
        stop_conditions_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        idempotency_key TEXT NOT NULL UNIQUE,
        attempt INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        lease_owner TEXT,
        lease_token TEXT,
        heartbeat_at TEXT,
        lease_expires_at TEXT,
        failure_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_tasks_claim ON intel_tasks(status, priority DESC, created_at);
      CREATE INDEX IF NOT EXISTS idx_intel_tasks_run ON intel_tasks(run_id, stage_id, status);

      CREATE TABLE IF NOT EXISTS intel_events (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        type TEXT NOT NULL,
        source TEXT NOT NULL,
        content TEXT NOT NULL,
        payload_json TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (run_id, sequence),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_artifacts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        task_id TEXT,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT,
        payload_json TEXT,
        citations_json TEXT NOT NULL DEFAULT '[]',
        source_refs_json TEXT NOT NULL DEFAULT '[]',
        content_hash TEXT NOT NULL,
        sensitivity TEXT NOT NULL DEFAULT 'internal',
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_artifacts_run ON intel_artifacts(run_id, created_at);

      CREATE TABLE IF NOT EXISTS intel_checkpoints (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        stage_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (run_id, sequence),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_plans (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        plan_hash TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (run_id, version),
        FOREIGN KEY (run_id) REFERENCES intel_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS intel_model_benchmarks (
        route TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        display_name TEXT NOT NULL,
        aa_alias TEXT,
        index_edition TEXT,
        intelligence_score REAL,
        source_url TEXT,
        retrieved_at TEXT,
        verification TEXT NOT NULL,
        config_label TEXT,
        manually_overridden INTEGER NOT NULL DEFAULT 0,
        override_reason TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS intel_browser_profiles (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        label TEXT NOT NULL,
        profile_directory TEXT NOT NULL UNIQUE,
        allowed_origins_json TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        status TEXT NOT NULL,
        concurrency_limit INTEGER NOT NULL DEFAULT 1,
        lease_owner TEXT,
        lease_token TEXT,
        lease_expires_at TEXT,
        last_health_check_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS intel_skill_versions (
        id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (skill_id, version)
      );
    `);
    const swarmManifestColumns = this.db.prepare('PRAGMA table_info(intel_swarm_manifests)').all() as Array<{ name: string }>;
    if (!swarmManifestColumns.some((column) => column.name === 'archived_at')) {
      this.db.exec('ALTER TABLE intel_swarm_manifests ADD COLUMN archived_at TEXT');
    }
  }

  private seedCuratedBenchmarks() {
    const insert = this.db.prepare(`
      INSERT INTO intel_model_benchmarks
      (route, provider, model, display_name, aa_alias, index_edition, intelligence_score, source_url, retrieved_at, verification, config_label, manually_overridden, override_reason, updated_at)
      VALUES (@route, @provider, @model, @displayName, @artificialAnalysisAlias, @intelligenceIndexEdition, @intelligenceScore, @sourceUrl, @retrievedAt, @verification, @configLabel, @manuallyOverridden, @overrideReason, @updatedAt)
      ON CONFLICT(route) DO NOTHING
    `);
    const transaction = this.db.transaction((records: ModelBenchmarkRecord[]) => records.forEach((record) => insert.run({
      ...record,
      artificialAnalysisAlias: record.artificialAnalysisAlias || null,
      intelligenceIndexEdition: record.intelligenceIndexEdition || null,
      intelligenceScore: record.intelligenceScore ?? null,
      sourceUrl: record.sourceUrl || null,
      retrievedAt: record.retrievedAt || null,
      configLabel: record.configLabel || null,
      manuallyOverridden: record.manuallyOverridden ? 1 : 0,
      overrideReason: record.overrideReason || null,
    })));
    transaction(CURATED_MODEL_BENCHMARKS);
  }

  private seedSourceAtlasDefaults() {
    const existing = Number((this.db.prepare('SELECT COUNT(*) AS value FROM intel_source_atlas').get() as any)?.value || 0);
    if (existing) return;
    const createdAt = nowIso();
    const defaults: SourceAuthorityProfile[] = [
      {
        id: 'source_atlas_public_record_identity_global_v1',
        version: 1,
        claimType: 'public_record_identity',
        domain: 'general',
        jurisdiction: 'global',
        preferredSourceClasses: ['government_registry', 'court_record', 'official_company_record', 'primary_contracting_record'],
        authorityRanks: { government_registry: 1, court_record: 0.95, official_company_record: 0.9, primary_contracting_record: 0.9, news: 0.45, social_platform: 0.25 },
        freshnessTtlSec: 60 * 60 * 24 * 30,
        corroborationRequired: 1,
        knownLimitations: ['Registry outages and search portal failures are not evidence of absence.'],
        authenticationRequired: false,
        archiveAlternatives: ['archive.org', 'state registry snapshots', 'contracting databases'],
        status: 'active',
        createdAt,
      },
      {
        id: 'source_atlas_financial_global_v1',
        version: 1,
        claimType: 'financial',
        domain: 'general',
        jurisdiction: 'global',
        preferredSourceClasses: ['sec_filing', 'issuer_press_release', 'exchange_notice', 'audited_report'],
        authorityRanks: { sec_filing: 1, audited_report: 0.95, issuer_press_release: 0.85, exchange_notice: 0.8, news: 0.55, social_platform: 0.2 },
        freshnessTtlSec: 60 * 60 * 24 * 7,
        corroborationRequired: 1,
        knownLimitations: ['Market and estimate claims decay quickly and require timestamped capture.'],
        authenticationRequired: false,
        archiveAlternatives: ['SEC EDGAR', 'issuer IR archive', 'exchange notices'],
        status: 'active',
        createdAt,
      },
      {
        id: 'source_atlas_social_signal_global_v1',
        version: 1,
        claimType: 'social_signal',
        domain: 'general',
        jurisdiction: 'global',
        preferredSourceClasses: ['platform_native_capture', 'verified_account_post', 'independent_archive'],
        authorityRanks: { platform_native_capture: 0.9, verified_account_post: 0.85, independent_archive: 0.7, news: 0.45 },
        freshnessTtlSec: 60 * 60 * 24,
        corroborationRequired: 2,
        knownLimitations: ['Screenshots and snippets are leads until captured with URL, timestamp, and account anchor.'],
        authenticationRequired: true,
        archiveAlternatives: ['archive.today', 'platform search', 'independent captures'],
        status: 'active',
        createdAt,
      },
    ];
    const insert = this.db.prepare('INSERT OR IGNORE INTO intel_source_atlas (id, version, claim_type, domain, jurisdiction, status, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    this.db.transaction(() => defaults.forEach((profile) => insert.run(profile.id, profile.version, profile.claimType, profile.domain, profile.jurisdiction, profile.status, stringify(profile), profile.createdAt)))();
  }

  private retireLegacyAlcoMemorySeed() {
    const exists = this.db.prepare('SELECT 1 FROM intel_agent_memories WHERE id = ?').get(RETIRED_LEGACY_ALCO_MEMORY_ID);
    if (exists) {
      this.deleteAgentMemory(RETIRED_LEGACY_ALCO_MEMORY_ID, 'retired_placeholder_seed');
      return;
    }
    // Older or partially migrated databases can retain the mirrored source
    // after the Agent Memory row has disappeared. Tombstone only that source;
    // the source-owned cleanup preserves any shared object/evidence authority.
    this.deleteWorldMemorySource(RETIRED_LEGACY_ALCO_SOURCE_ID, {
      reason: 'retired_legacy_alco_placeholder_seed',
    });
  }

  private failStaleRecoveringRuns() {
    const at = nowIso();
    const cutoff = new Date(Date.now() - 5 * 60_000).toISOString();
    const result = this.db.prepare(`
      UPDATE intel_runs
      SET status = 'failed', updated_at = ?
      WHERE status = 'recovering' AND updated_at < ?
    `).run(at, cutoff);
    if (result.changes > 0) {
      console.warn(`[Intel Runtime] Moved ${result.changes} stale recovering run(s) to failed state.`);
    }
  }

  private markInterruptedRunsRecovering() {
    this.failStaleRecoveringRuns();
    const at = nowIso();
    this.db.prepare(`
      UPDATE intel_runs
      SET status = 'recovering', updated_at = ?
      WHERE status = 'running'
    `).run(at);
  }

  saveSwarmManifestVersion(input: {
    manifest: SwarmManifest;
    createdBy?: string;
    expectedLatestVersionId?: string | null;
  }): StoredSwarmManifestVersion {
    if (!input.manifest || typeof input.manifest !== 'object') {
      throw Object.assign(new Error('A Swarm manifest is required.'), { statusCode: 400 });
    }
    const manifestId = String(input.manifest.id || '').trim();
    if (!manifestId) throw Object.assign(new Error('Swarm manifest id is required.'), { statusCode: 400 });
    const existing = this.db.prepare('SELECT * FROM intel_swarm_manifests WHERE id = ?').get(manifestId) as any;
    if (input.expectedLatestVersionId !== undefined
      && (existing?.latest_version_id || null) !== input.expectedLatestVersionId) {
      throw Object.assign(new Error('Swarm manifest changed since it was opened.'), {
        statusCode: 409,
        detail: { expectedLatestVersionId: input.expectedLatestVersionId, actualLatestVersionId: existing?.latest_version_id || null },
      });
    }
    const latest = this.db.prepare('SELECT COALESCE(MAX(version), 0) AS value FROM intel_swarm_manifest_versions WHERE manifest_id = ?').get(manifestId) as any;
    const nextVersion = Number(latest?.value || 0) + 1;
    const at = nowIso();
    const manifest = JSON.parse(JSON.stringify({
      ...input.manifest,
      id: manifestId,
      version: nextVersion,
      createdAt: existing?.created_at || input.manifest.createdAt || at,
      updatedAt: at,
    })) as SwarmManifest;
    const validation = validateSwarmManifest(manifest);
    if (!validation.valid) {
      throw Object.assign(new Error(`Swarm manifest validation failed with ${validation.errors.length} error(s).`), {
        statusCode: 422,
        detail: validation,
      });
    }
    const manifestHash = hashSwarmManifest(manifest);
    const versionId = id('swver');
    const createdBy = String(input.createdBy || 'local-operator').trim() || 'local-operator';
    const status = manifest.governance.publicationStatus;
    const transaction = this.db.transaction(() => {
      if (existing) {
        this.db.prepare(`
          UPDATE intel_swarm_manifests
          SET name = ?, description = ?, latest_version_id = ?, updated_at = ?
          WHERE id = ?
        `).run(manifest.name, manifest.description, versionId, at, manifestId);
      } else {
        this.db.prepare(`
          INSERT INTO intel_swarm_manifests
          (id, name, description, latest_version_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(manifestId, manifest.name, manifest.description, versionId, manifest.createdAt, at);
      }
      this.db.prepare(`
        INSERT INTO intel_swarm_manifest_versions
        (id, manifest_id, version, manifest_hash, schema_version, status, manifest_json, validation_json, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        versionId,
        manifestId,
        nextVersion,
        manifestHash,
        manifest.schemaVersion,
        status,
        stringify(manifest),
        stringify(validation),
        createdBy,
        at,
      );
    });
    transaction();
    return this.getSwarmManifestVersion(versionId)!;
  }

  getSwarmManifest(manifestId: string): StoredSwarmManifestSummary | null {
    const row = this.db.prepare(`
      SELECT m.*, COALESCE(v.version, 0) AS latest_version
      FROM intel_swarm_manifests m
      LEFT JOIN intel_swarm_manifest_versions v ON v.id = m.latest_version_id
      WHERE m.id = ?
    `).get(manifestId);
    return row ? rowToSwarmManifestSummary(row) : null;
  }

  listSwarmManifests(limit = 100): StoredSwarmManifestSummary[] {
    return this.db.prepare(`
      SELECT m.*, COALESCE(v.version, 0) AS latest_version
      FROM intel_swarm_manifests m
      LEFT JOIN intel_swarm_manifest_versions v ON v.id = m.latest_version_id
      WHERE m.archived_at IS NULL
      ORDER BY m.updated_at DESC
      LIMIT ?
    `).all(Math.max(1, Math.min(Number(limit || 100), 500))).map(rowToSwarmManifestSummary);
  }

  archiveSwarmManifest(manifestId: string) {
    const manifest = this.getSwarmManifest(manifestId);
    if (!manifest) throw Object.assign(new Error('Swarm manifest not found.'), { statusCode: 404 });
    const latest = manifest.latestVersionId ? this.getSwarmManifestVersion(manifest.latestVersionId) : null;
    if (latest?.manifest.presetKind !== 'custom') {
      throw Object.assign(new Error('Built-in Swarm presets cannot be deleted.'), { statusCode: 409 });
    }
    const at = nowIso();
    this.db.prepare('UPDATE intel_swarm_manifests SET archived_at = ?, updated_at = ? WHERE id = ?').run(at, at, manifestId);
    return { archived: true, manifestId };
  }

  getSwarmManifestVersion(versionId: string): StoredSwarmManifestVersion | null {
    const row = this.db.prepare('SELECT * FROM intel_swarm_manifest_versions WHERE id = ?').get(versionId);
    if (!row) return null;
    const version = rowToSwarmManifestVersion(row);
    if (!version.manifest || hashSwarmManifest(version.manifest) !== version.manifestHash) {
      throw Object.assign(new Error(`Stored Swarm manifest version ${versionId} failed its integrity check.`), { statusCode: 500 });
    }
    return version;
  }

  listSwarmManifestVersions(manifestId: string, limit = 100): StoredSwarmManifestVersion[] {
    return this.db.prepare(`
      SELECT * FROM intel_swarm_manifest_versions
      WHERE manifest_id = ?
      ORDER BY version DESC
      LIMIT ?
    `).all(manifestId, Math.max(1, Math.min(Number(limit || 100), 500))).map((row: any) => {
      const version = rowToSwarmManifestVersion(row);
      if (!version.manifest || hashSwarmManifest(version.manifest) !== version.manifestHash) {
        throw Object.assign(new Error(`Stored Swarm manifest version ${version.id} failed its integrity check.`), { statusCode: 500 });
      }
      return version;
    });
  }

  setActiveSwarmSelection(selectionKey: string, versionId: string): SwarmActiveSelection {
    const key = String(selectionKey || '').trim();
    if (!key || key.length > 160) throw Object.assign(new Error('A valid Swarm selection key is required.'), { statusCode: 400 });
    const version = this.getSwarmManifestVersion(versionId);
    if (!version) throw Object.assign(new Error('Swarm manifest version not found.'), { statusCode: 404 });
    const at = nowIso();
    this.db.prepare(`
      INSERT INTO intel_swarm_active_selections (selection_key, manifest_id, version_id, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(selection_key) DO UPDATE SET
        manifest_id = excluded.manifest_id,
        version_id = excluded.version_id,
        updated_at = excluded.updated_at
    `).run(key, version.manifestId, version.id, at);
    return this.getActiveSwarmSelection(key)!;
  }

  getActiveSwarmSelection(selectionKey: string): SwarmActiveSelection | null {
    const row = this.db.prepare(`
      SELECT s.*, v.manifest_hash
      FROM intel_swarm_active_selections s
      JOIN intel_swarm_manifest_versions v ON v.id = s.version_id
      WHERE s.selection_key = ?
    `).get(String(selectionKey || '').trim());
    return row ? rowToSwarmSelection(row) : null;
  }

  getRunSwarmManifest(runId: string): FrozenRunSwarmManifest | null {
    const row = this.db.prepare('SELECT * FROM intel_run_swarm_snapshots WHERE run_id = ?').get(runId);
    if (!row) return null;
    const frozen = rowToFrozenRunSwarm(row);
    if (!frozen.manifest || hashSwarmManifest(frozen.manifest) !== frozen.manifestHash) {
      throw Object.assign(new Error(`Frozen Swarm manifest for run ${runId} failed its integrity check.`), { statusCode: 500 });
    }
    if (!frozen.compilation || sha256(frozen.compilation) !== frozen.compilationHash) {
      throw Object.assign(new Error(`Frozen Swarm compilation for run ${runId} failed its integrity check.`), { statusCode: 500 });
    }
    return frozen;
  }

  listRunSwarmNodeExecutions(runId: string) {
    return (this.db.prepare(`
      SELECT * FROM intel_swarm_node_executions
      WHERE run_id = ?
      ORDER BY rowid
    `).all(runId) as any[]).map((row) => ({
      runId: row.run_id,
      nodeId: row.node_id,
      nodeKind: row.node_kind,
      status: row.status,
      reason: row.reason,
      selectedEdgeIds: parseJson(row.selected_edge_ids_json, []),
      reachedByEdgeIds: parseJson(row.reached_by_edge_ids_json, []),
      attempts: Number(row.attempts || 0),
      output: parseJson(row.output_json, null),
      error: parseJson(row.error_json, null),
      startedAt: row.started_at || null,
      completedAt: row.completed_at || null,
      updatedAt: row.updated_at,
    }));
  }

  transitionRunSwarmNode(input: {
    runId: string;
    nodeId: string;
    status: 'running' | 'completed' | 'failed';
    output?: unknown;
    error?: unknown;
    source?: string;
  }) {
    const frozen = this.getRunSwarmManifest(input.runId);
    if (!frozen) throw Object.assign(new Error('Run does not have a frozen Swarm graph.'), { statusCode: 404 });
    const expandedTask = expandCompiledSwarmTasks(frozen.compilation).find((task) => task.nodeId === input.nodeId);
    const graphNode = frozen.compilation.executionGraph.nodes.find((candidate) => candidate.nodeId === input.nodeId);
    if (!expandedTask && !graphNode) {
      throw Object.assign(new Error(`Frozen Swarm node ${input.nodeId} was not found.`), { statusCode: 404 });
    }
    const row = this.db.prepare(`
      SELECT * FROM intel_swarm_node_executions WHERE run_id = ? AND node_id = ?
    `).get(input.runId, input.nodeId) as any;
    if (!row) throw Object.assign(new Error(`Swarm execution node ${input.nodeId} was not initialized.`), { statusCode: 409 });
    if (['skipped', 'blocked', 'awaiting_approval'].includes(String(row.status))) {
      throw Object.assign(new Error(`Swarm node ${input.nodeId} cannot execute while ${row.status}.`), { statusCode: 409 });
    }
    if (row.status === 'completed') {
      if (input.status === 'completed') return this.listRunSwarmNodeExecutions(input.runId).find((node) => node.nodeId === input.nodeId)!;
      throw Object.assign(new Error(`Completed Swarm node ${input.nodeId} is immutable.`), { statusCode: 409 });
    }
    const maxAttempts = expandedTask ? Math.max(1, expandedTask.executionPolicy.retry.maxAttempts) : 1;
    const nextAttempts = Number(row.attempts || 0) + (input.status === 'running' ? 1 : 0);
    if (input.status === 'running' && nextAttempts > maxAttempts) {
      throw Object.assign(new Error(`Swarm node ${input.nodeId} exhausted its ${maxAttempts} allowed attempt(s).`), { statusCode: 409 });
    }
    const at = nowIso();
    this.db.prepare(`
      UPDATE intel_swarm_node_executions SET
        status = ?,
        attempts = ?,
        output_json = CASE WHEN ? = 'completed' THEN ? ELSE output_json END,
        error_json = CASE WHEN ? = 'failed' THEN ? ELSE error_json END,
        started_at = CASE WHEN ? = 'running' THEN COALESCE(started_at, ?) ELSE started_at END,
        completed_at = CASE WHEN ? IN ('completed','failed') THEN ? ELSE NULL END,
        updated_at = ?
      WHERE run_id = ? AND node_id = ?
    `).run(
      input.status,
      nextAttempts,
      input.status,
      stringify(input.output ?? null),
      input.status,
      stringify(input.error ?? null),
      input.status,
      at,
      input.status,
      at,
      at,
      input.runId,
      input.nodeId,
    );
    const templateNodeId = input.nodeId.replace(/::instance:\d+$/, '');
    if (templateNodeId !== input.nodeId && ['completed', 'failed'].includes(input.status)) {
      const siblings = this.db.prepare(`
        SELECT status FROM intel_swarm_node_executions
        WHERE run_id = ? AND node_id LIKE ?
      `).all(input.runId, `${templateNodeId}::instance:%`) as Array<{ status: string }>;
      if (siblings.length && siblings.every((sibling) => ['completed', 'failed'].includes(sibling.status))) {
        const aggregateStatus = siblings.some((sibling) => sibling.status === 'failed') ? 'failed' : 'completed';
        this.db.prepare(`
          UPDATE intel_swarm_node_executions
          SET status = ?, completed_at = ?, updated_at = ?, reason = ?
          WHERE run_id = ? AND node_id = ?
        `).run(
          aggregateStatus,
          at,
          at,
          `All ${siblings.length} expanded agent instance(s) reached a terminal state.`,
          input.runId,
          templateNodeId,
        );
      }
    }
    this.appendEvent(input.runId, `swarm.node.${input.status}`, input.source || 'Swarm Runtime', `${input.nodeId}: ${input.status}`, {
      nodeId: input.nodeId,
      status: input.status,
      attempts: nextAttempts,
    });
    return this.listRunSwarmNodeExecutions(input.runId).find((node) => node.nodeId === input.nodeId)!;
  }

  decideRunSwarmApproval(input: {
    runId: string;
    nodeId: string;
    decision: 'approved' | 'rejected';
    actor: string;
    reason?: string;
  }) {
    const frozen = this.getRunSwarmManifest(input.runId);
    if (!frozen) throw Object.assign(new Error('Run does not have a frozen Swarm graph.'), { statusCode: 404 });
    const node = frozen.compilation.executionGraph.nodes.find((candidate) => candidate.nodeId === input.nodeId);
    if (!node || node.kind !== 'human_approval') {
      throw Object.assign(new Error('Swarm approval node not found.'), { statusCode: 404 });
    }
    const at = nowIso();
    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO intel_swarm_approvals (run_id, node_id, decision, actor, reason, decided_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id, node_id) DO UPDATE SET
          decision = excluded.decision,
          actor = excluded.actor,
          reason = excluded.reason,
          decided_at = excluded.decided_at
      `).run(input.runId, input.nodeId, input.decision, input.actor, input.reason || null, at);
      const approvals = this.db.prepare('SELECT node_id, decision FROM intel_swarm_approvals WHERE run_id = ?').all(input.runId) as Array<{ node_id: string; decision: string }>;
      const plan = planSwarmGraphExecution(frozen.compilation, {
        approvedNodeIds: approvals.filter((approval) => approval.decision === 'approved').map((approval) => approval.node_id),
        rejectedNodeIds: approvals.filter((approval) => approval.decision === 'rejected').map((approval) => approval.node_id),
      });
      const update = this.db.prepare(`
        UPDATE intel_swarm_node_executions
        SET status = ?, reason = ?, selected_edge_ids_json = ?, reached_by_edge_ids_json = ?, updated_at = ?
        WHERE run_id = ? AND node_id = ? AND attempts = 0
      `);
      const updateInstances = this.db.prepare(`
        UPDATE intel_swarm_node_executions
        SET status = ?, reason = ?, selected_edge_ids_json = ?, reached_by_edge_ids_json = ?, updated_at = ?
        WHERE run_id = ? AND node_id LIKE ? AND attempts = 0
      `);
      for (const decision of plan.nodeDecisions) {
        const isEntry = frozen.compilation.executionGraph.entryNodeIds.includes(decision.nodeId);
        const status = decision.status === 'completed' ? isEntry ? 'ready' : 'pending' : decision.status;
        update.run(
          status,
          decision.reason,
          stringify(decision.selectedEdgeIds),
          stringify(decision.reachedByEdgeIds),
          at,
          input.runId,
          decision.nodeId,
        );
        updateInstances.run(
          status,
          decision.reason,
          stringify(decision.selectedEdgeIds),
          stringify(decision.reachedByEdgeIds),
          at,
          input.runId,
          `${decision.nodeId}::instance:%`,
        );
      }
    })();
    this.appendEvent(input.runId, 'swarm.approval', input.actor, `${input.decision} ${input.nodeId}`, {
      nodeId: input.nodeId,
      decision: input.decision,
      reason: input.reason || null,
    });
    return {
      approval: { ...input, decidedAt: at },
      nodes: this.listRunSwarmNodeExecutions(input.runId),
    };
  }

  private resolveRunSwarmVersion(versionId?: string | null, selectionKey?: string | null) {
    if (versionId) {
      const version = this.getSwarmManifestVersion(versionId);
      if (!version) throw Object.assign(new Error('Swarm manifest version not found.'), { statusCode: 404 });
      return version;
    }
    if (!selectionKey) return null;
    const selection = this.getActiveSwarmSelection(selectionKey);
    if (!selection) throw Object.assign(new Error('Active Swarm selection not found.'), { statusCode: 404 });
    return this.getSwarmManifestVersion(selection.versionId);
  }

  createRun(input: {
    sessionId?: string | null;
    scope: IntelRun['scope'];
    title: string;
    objective: string;
    mode: IntelRunMode;
    modelRoute: string;
    modelSnapshot?: ModelBenchmarkRecord | null;
    selectedAgents?: string[];
    selectedSkillVersions?: string[];
    budget?: Partial<IntelBudgetLedger>;
    metadata?: Record<string, unknown>;
    swarmManifestVersionId?: string | null;
    swarmSelectionKey?: string | null;
    swarmRunOverrides?: SwarmRunOverrides;
    swarmBudgetOverrides?: Partial<SwarmManifest['budget']>;
    swarmQuantityContext?: SwarmCompileOptions['quantityContext'];
  }): IntelRun {
    const runId = id('irun');
    const at = nowIso();
    const budget = normalizeBudget(input.budget);
    const swarmVersion = this.resolveRunSwarmVersion(input.swarmManifestVersionId, input.swarmSelectionKey);
    if (swarmVersion && input.mode !== swarmVersion.manifest.runtimeMode) {
      throw Object.assign(new Error(`Run mode ${input.mode} does not match Swarm runtime mode ${swarmVersion.manifest.runtimeMode}.`), { statusCode: 409 });
    }
    const frozenRunOverrides = swarmVersion
      ? normalizeSwarmRunOverrides(input.swarmRunOverrides, input.swarmBudgetOverrides, swarmVersion.manifest)
      : null;
    const swarmCompilation = swarmVersion
      ? compileSwarmManifest(swarmVersion.manifest, {
          objective: input.objective,
          runBudgetOverride: frozenRunOverrides?.budget,
          runOverrides: frozenRunOverrides || undefined,
          quantityContext: input.swarmQuantityContext,
        })
      : null;
    if (swarmVersion && swarmCompilation) assertSwarmCompilationBoundary(swarmVersion, swarmCompilation);
    const swarmCompilationHash = swarmCompilation ? sha256(swarmCompilation) : null;
    const swarmExecutionPlan = swarmCompilation ? planSwarmGraphExecution(swarmCompilation) : null;
    // The frozen compilation owns the executable identity. Persist the resolved
    // instance names (including competitive/quorum/fan-out suffixes), otherwise
    // durable authorization and UI state disagree with the tasks that actually run.
    const selectedAgents = swarmCompilation
      ? expandCompiledSwarmTasks(swarmCompilation).map((task) => task.agentName)
      : input.selectedAgents || [];
    const insertRun = this.db.prepare(`
      INSERT INTO intel_runs
      (id, session_id, scope, title, objective, mode, status, model_route, model_snapshot_json, active_stage, plan_version, selected_agents_json, selected_skill_versions_json, budget_json, metadata_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, 'intake', 0, ?, ?, ?, ?, ?, ?)
    `);
    const insertStage = this.db.prepare(`
      INSERT INTO intel_stages
      (run_id, stage_id, label, objective, status, dependencies_json, parallel, completion_criteria_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const transaction = this.db.transaction(() => {
      insertRun.run(
        runId,
        input.sessionId || null,
        input.scope,
        input.title,
        input.objective,
        input.mode,
        input.modelRoute,
        stringify(input.modelSnapshot || null),
        stringify(selectedAgents),
        stringify(input.selectedSkillVersions || []),
        stringify(budget),
        stringify(input.metadata || {}),
        at,
        at,
      );
      INTEL_STAGE_BLUEPRINT.forEach((stage, index) => insertStage.run(
        runId,
        stage.id,
        stage.label,
        stage.objective,
        index === 0 ? 'ready' : 'pending',
        stringify(stage.dependencies),
        stage.parallel ? 1 : 0,
        stringify(stage.completionCriteria),
      ));
      this.db.prepare('INSERT OR IGNORE INTO intel_run_sequences (run_id, next_sequence) VALUES (?, 1)').run(runId);
      if (swarmVersion) {
        this.db.prepare(`
          INSERT INTO intel_run_swarm_snapshots
          (run_id, manifest_id, version_id, version, manifest_hash, manifest_json, validation_json, run_overrides_json, compilation_json, compilation_hash, frozen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          runId,
          swarmVersion.manifestId,
          swarmVersion.id,
          swarmVersion.version,
          swarmVersion.manifestHash,
          stringify(swarmVersion.manifest),
          stringify(swarmVersion.validation),
          stringify(frozenRunOverrides),
          stringify(swarmCompilation),
          swarmCompilationHash,
          at,
        );
        const insertSwarmNode = this.db.prepare(`
          INSERT INTO intel_swarm_node_executions
          (run_id, node_id, node_kind, status, reason, selected_edge_ids_json, reached_by_edge_ids_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const decision of swarmExecutionPlan?.nodeDecisions || []) {
          const isEntry = swarmCompilation?.executionGraph.entryNodeIds.includes(decision.nodeId);
          const status = decision.status === 'completed'
            ? isEntry ? 'ready' : 'pending'
            : decision.status;
          insertSwarmNode.run(
            runId,
            decision.nodeId,
            decision.kind,
            status,
            decision.reason,
            stringify(decision.selectedEdgeIds),
            stringify(decision.reachedByEdgeIds),
            at,
          );
        }
        for (const task of expandCompiledSwarmTasks(swarmCompilation!)) {
          const templateNodeId = task.nodeId.replace(/::instance:\d+$/, '');
          if (task.nodeId === templateNodeId) continue;
          const templateDecision = swarmExecutionPlan?.nodeDecisions.find((decision) => decision.nodeId === templateNodeId);
          const status = templateDecision?.status === 'completed' ? 'pending' : templateDecision?.status || 'pending';
          insertSwarmNode.run(
            runId,
            task.nodeId,
            'agent_instance',
            status,
            `Expanded immutable agent instance for ${templateNodeId}.`,
            stringify(templateDecision?.selectedEdgeIds || []),
            stringify(templateDecision?.reachedByEdgeIds || []),
            at,
          );
        }
      }
    });
    transaction();
    this.appendEvent(runId, 'run.created', 'Intel Runtime', `Created ${input.mode} investigation: ${input.title}`, {
      mode: input.mode,
      scope: input.scope,
      swarm: swarmVersion ? {
        manifestId: swarmVersion.manifestId,
        versionId: swarmVersion.id,
        version: swarmVersion.version,
        manifestHash: swarmVersion.manifestHash,
      } : null,
    });
    return this.getRun(runId)!;
  }

  getRun(runId: string) {
    const row = this.db.prepare('SELECT * FROM intel_runs WHERE id = ?').get(runId);
    return row ? rowToRun(row) : null;
  }

  listRuns(filters: { status?: string; sessionId?: string; limit?: number } = {}) {
    this.failStaleRecoveringRuns();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.status) { clauses.push('status = ?'); params.push(filters.status); }
    if (filters.sessionId) { clauses.push('session_id = ?'); params.push(filters.sessionId); }
    params.push(Math.max(1, Math.min(Number(filters.limit || 100), 500)));
    return this.db.prepare(`SELECT * FROM intel_runs ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ?`).all(...params).map(rowToRun);
  }

  getSnapshot(runId: string): IntelRunSnapshot | null {
    const run = this.getRun(runId);
    if (!run) return null;
    const stages = this.db.prepare('SELECT * FROM intel_stages WHERE run_id = ? ORDER BY rowid').all(runId).map(rowToStage);
    const tasks = this.db.prepare('SELECT * FROM intel_tasks WHERE run_id = ? ORDER BY priority DESC, created_at').all(runId).map(rowToTask);
    const events = this.listEvents(runId);
    const artifacts = this.db.prepare('SELECT * FROM intel_artifacts WHERE run_id = ? ORDER BY created_at').all(runId).map(rowToArtifact);
    const planRow = this.db.prepare('SELECT * FROM intel_plans WHERE run_id = ? ORDER BY version DESC LIMIT 1').get(runId);
    const checkpointRow = this.db.prepare('SELECT * FROM intel_checkpoints WHERE run_id = ? ORDER BY sequence DESC LIMIT 1').get(runId);
    return {
      run,
      stages,
      tasks,
      events,
      artifacts,
      plan: planRow ? rowToPlan(planRow) : null,
      checkpoint: checkpointRow ? rowToCheckpoint(checkpointRow) : null,
      reasoning: this.getLatestReasoningSnapshot(runId),
      validation: this.getLatestValidationReport(runId),
    };
  }

  updateRunStatus(runId: string, status: IntelRunStatus, detail = '') {
    const current = this.getRun(runId);
    if (!current) return null;
    if (['succeeded', 'failed', 'cancelled'].includes(current.status) && status !== current.status) {
      throw Object.assign(new Error(`Terminal run ${runId} cannot transition from ${current.status} to ${status}.`), { statusCode: 409 });
    }
    const at = nowIso();
    const runningWorkers = Number((this.db.prepare("SELECT COUNT(*) AS value FROM intel_tasks WHERE run_id = ? AND status IN ('leased','running')").get(runId) as any)?.value || 0);
    const effectiveStatus: IntelRunStatus = status === 'paused' && runningWorkers > 0 ? 'pausing' : status;
    const controlDirective = status === 'cancelled' ? 'cancel' : status === 'paused' || status === 'pausing' ? 'pause' : status === 'running' ? 'run' : current.controlDirective;
    const startedAt = effectiveStatus === 'running' ? current.startedAt || at : current.startedAt;
    const finishedAt = ['succeeded', 'failed', 'cancelled'].includes(effectiveStatus) ? at : null;
    this.db.prepare('UPDATE intel_runs SET status = ?, control_directive = ?, started_at = ?, finished_at = ?, updated_at = ? WHERE id = ?').run(effectiveStatus, controlDirective, startedAt, finishedAt, at, runId);
    if (status === 'cancelled') {
      this.db.prepare("UPDATE intel_tasks SET status = 'cancelled', lease_owner = NULL, lease_token = NULL, heartbeat_at = NULL, lease_expires_at = NULL, updated_at = ? WHERE run_id = ? AND status IN ('queued','leased','running','paused')").run(at, runId);
      this.db.prepare("UPDATE intel_budget_reservations SET status = 'released', settled_at = ? WHERE run_id = ? AND status = 'reserved'").run(at, runId);
    } else if (status === 'failed') {
      this.db.prepare("UPDATE intel_budget_reservations SET status = 'released', settled_at = ? WHERE run_id = ? AND status = 'reserved'").run(at, runId);
    } else if (status === 'running') {
      this.db.prepare("UPDATE intel_tasks SET status = 'queued', lease_owner = NULL, lease_token = NULL, heartbeat_at = NULL, lease_expires_at = NULL, updated_at = ? WHERE run_id = ? AND status = 'paused'").run(at, runId);
    }
    this.appendEvent(runId, `run.${effectiveStatus}`, 'Intel Runtime', detail || `Run status changed to ${effectiveStatus}.`, { status: effectiveStatus, controlDirective });
    if (['succeeded', 'failed', 'cancelled'].includes(effectiveStatus)) {
      this.events.removeAllListeners(runId);
    }
    return this.getRun(runId);
  }

  setActiveStage(runId: string, stageId: IntelStageId, status: IntelStage['status'] = 'running') {
    const at = nowIso();
    const stage = this.db.prepare('SELECT * FROM intel_stages WHERE run_id = ? AND stage_id = ?').get(runId, stageId);
    if (!stage) throw Object.assign(new Error(`Stage ${stageId} was not found.`), { statusCode: 404 });
    this.db.transaction(() => {
      this.db.prepare('UPDATE intel_runs SET active_stage = ?, updated_at = ? WHERE id = ?').run(stageId, at, runId);
      this.db.prepare(`UPDATE intel_stages SET status = ?, started_at = COALESCE(started_at, ?), completed_at = CASE WHEN ? = 'completed' THEN ? ELSE completed_at END WHERE run_id = ? AND stage_id = ?`).run(status, at, status, at, runId, stageId);
    })();
    this.appendEvent(runId, `stage.${status}`, 'Intel Runtime', `${stage.label}: ${status}`, { stageId });
  }

  getFinalizationBlockers(runId: string) {
    const run = this.getRun(runId);
    if (!run) return [{ type: 'run_missing', message: 'Intel run was not found.' }];
    const blockers: Array<Record<string, unknown>> = [];
    const blockingTasks = this.db.prepare("SELECT id, stage_id, agent_name, status FROM intel_tasks WHERE run_id = ? AND status IN ('queued','leased','running','paused','failed') ORDER BY stage_id, priority DESC").all(runId) as any[];
    blockingTasks.forEach((task) => blockers.push({ type: 'task_not_terminal', taskId: task.id, stageId: task.stage_id, agentName: task.agent_name, status: task.status }));
    const blockedStages = this.db.prepare("SELECT stage_id, status FROM intel_stages WHERE run_id = ? AND status IN ('blocked','cancelled') ORDER BY rowid").all(runId) as any[];
    blockedStages.forEach((stage) => blockers.push({ type: 'stage_blocked', stageId: stage.stage_id, status: stage.status }));
    const acceptedPlan = this.db.prepare("SELECT * FROM intel_plans WHERE run_id = ? AND status = 'accepted' ORDER BY version DESC LIMIT 1").get(runId);
    if (acceptedPlan) {
      const plan = rowToPlan(acceptedPlan);
      if (run.planVersion !== plan.version) blockers.push({ type: 'plan_version_mismatch', runPlanVersion: run.planVersion, acceptedPlanVersion: plan.version });
      if (run.acceptedPlanHash && run.acceptedPlanHash !== plan.planHash) blockers.push({ type: 'plan_hash_mismatch', runPlanHash: run.acceptedPlanHash, acceptedPlanHash: plan.planHash });
      if (run.executedPlanVersion != null && run.executedPlanVersion !== plan.version) blockers.push({ type: 'executed_plan_mismatch', executedPlanVersion: run.executedPlanVersion, acceptedPlanVersion: plan.version });
    }
    const finalReport = this.db.prepare("SELECT id FROM intel_artifacts WHERE run_id = ? AND kind = 'final_report' ORDER BY created_at DESC LIMIT 1").get(runId) as any;
    if (!finalReport) blockers.push({ type: 'final_report_missing', message: 'A final_report artifact is required before finalization.' });
    const validation = this.getLatestValidationReport(runId);
    if (!validation?.passed && !validation?.answerWithLimitations) blockers.push({ type: 'claim_linter_not_passed', message: 'The latest Claim Linter validation report must pass or explicitly authorize an answer with limitations before finalization.', validation: validation || null });
    return blockers;
  }

  completeRun(runId: string, detail = 'Intel investigation completed.') {
    const run = this.getRun(runId);
    if (!run) return null;
    const at = nowIso();
    const blockers = this.getFinalizationBlockers(runId);
    if (blockers.length) {
      throw Object.assign(new Error(`Intel run ${runId} cannot finalize; ${blockers.length} blocking invariant(s) remain.`), { statusCode: 409, detail: { blockers } });
    }
    this.db.transaction(() => {
      this.db.prepare("UPDATE intel_stages SET status = 'completed', started_at = COALESCE(started_at, ?), completed_at = COALESCE(completed_at, ?) WHERE run_id = ? AND stage_id = 'alco_final' AND status != 'cancelled'").run(at, at, runId);
      this.db.prepare("UPDATE intel_runs SET status = 'succeeded', active_stage = 'alco_final', finished_at = ?, updated_at = ? WHERE id = ?").run(at, at, runId);
    })();
    this.appendEvent(runId, 'run.succeeded', 'ALCO Final', detail, { status: 'succeeded' });
    return this.getRun(runId);
  }

  appendEvent(runId: string, type: string, source: string, content: string, payload?: Record<string, unknown>) {
    const event = this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO intel_run_sequences (run_id, next_sequence) VALUES (?, ?)').run(runId, Number((this.db.prepare('SELECT COALESCE(MAX(sequence), 0) + 1 AS value FROM intel_events WHERE run_id = ?').get(runId) as any)?.value || 1));
      const sequence = Number((this.db.prepare('SELECT next_sequence AS value FROM intel_run_sequences WHERE run_id = ?').get(runId) as any)?.value || 1);
      this.db.prepare('UPDATE intel_run_sequences SET next_sequence = next_sequence + 1 WHERE run_id = ?').run(runId);
      const value: IntelRunEvent = { id: id('ievt'), runId, sequence, type, source, content, payload, createdAt: nowIso() };
      this.db.prepare('INSERT INTO intel_events (id, run_id, sequence, type, source, content, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(value.id, runId, sequence, type, source, content, stringify(payload), value.createdAt);
      this.db.prepare('UPDATE intel_runs SET updated_at = ? WHERE id = ?').run(value.createdAt, runId);
      return value;
    })();
    this.events.emit(runId, event);
    return event;
  }

  listEvents(runId: string, afterSequence = 0, limit = 2_000) {
    return this.db.prepare('SELECT * FROM intel_events WHERE run_id = ? AND sequence > ? ORDER BY sequence LIMIT ?').all(runId, afterSequence, Math.max(1, Math.min(limit, 10_000))).map(rowToEvent);
  }

  subscribe(runId: string, listener: (event: IntelRunEvent) => void) {
    this.events.on(runId, listener);
    return () => this.events.off(runId, listener);
  }

  private activeBudgetReservations(runId: string): Required<IntelBudgetAmount> {
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(tokens),0) AS tokens, COALESCE(SUM(searches),0) AS searches,
        COALESCE(SUM(dollars_usd),0) AS dollarsUsd, COALESCE(SUM(wall_clock_sec),0) AS wallClockSec,
        COALESCE(SUM(browser_sec),0) AS browserSec, COALESCE(SUM(model_calls),0) AS modelCalls,
        COALESCE(SUM(tool_calls),0) AS toolCalls
      FROM intel_budget_reservations WHERE run_id = ? AND status = 'reserved'
    `).get(runId) as any;
    return normalizeBudgetAmount(row);
  }

  private assertBudgetCapacity(run: IntelRun, requested: Required<IntelBudgetAmount>) {
    const active = this.activeBudgetReservations(run.id);
    const overages = [
      ['tokens', run.budget.tokensUsed + active.tokens + requested.tokens, run.budget.tokenBudget],
      ['searches', run.budget.searchesUsed + active.searches + requested.searches, run.budget.searchBudget],
      ['dollarsUsd', run.budget.dollarsUsedUsd + active.dollarsUsd + requested.dollarsUsd, run.budget.dollarBudgetUsd],
      ['wallClockSec', run.budget.wallClockUsedSec + active.wallClockSec + requested.wallClockSec, run.budget.wallClockSec],
      ['browserSec', run.budget.browserUsedSec + active.browserSec + requested.browserSec, run.budget.browserSec || 0],
      ['modelCalls', (run.budget.modelCalls || 0) + (active.modelCalls || 0) + (requested.modelCalls || 0), run.budget.modelCallBudget || 50],
      ['toolCalls', (run.budget.toolCalls || 0) + (active.toolCalls || 0) + (requested.toolCalls || 0), run.budget.toolCallBudget || 100],
    ].filter(([, projected, limit]) => Number(projected) > Number(limit));
    if (overages.length) {
      throw Object.assign(new Error('Intel budget exhausted before task/tool execution.'), { statusCode: 409, detail: { type: 'budget_exhausted', overages } });
    }
  }

  expireOrphanedReservations() {
    const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
    const result = this.db.prepare(
      "UPDATE intel_budget_reservations SET status = 'released', settled_at = ?, actual_json = '{\"reason\":\"stale reservation sweep\"}' WHERE status = 'reserved' AND created_at < ?"
    ).run(nowIso(), cutoff);
    if (result.changes > 0) {
      console.warn(`[Intel Budget] Swept ${result.changes} stale budget reservations.`);
    }
  }

  reserveBudget(input: { runId: string; taskId?: string | null; idempotencyKey: string; amount: IntelBudgetAmount }) {
    this.expireOrphanedReservations();
    return this.db.transaction(() => {
      const requested = normalizeBudgetAmount(input.amount);
      const existing = this.db.prepare('SELECT * FROM intel_budget_reservations WHERE idempotency_key = ?').get(input.idempotencyKey);
      if (existing) return rowToBudgetReservation(existing);
      const run = this.getRun(input.runId);
      if (!run) throw Object.assign(new Error('Intel run not found.'), { statusCode: 404 });
      if (run.status === 'cancelled' || run.controlDirective === 'cancel') throw Object.assign(new Error('Cannot reserve budget for a cancelled run.'), { statusCode: 409 });
      this.assertBudgetCapacity(run, requested);
      const reservation: BudgetReservation = {
        id: id('ibr'),
        runId: input.runId,
        taskId: input.taskId || null,
        idempotencyKey: input.idempotencyKey,
        status: 'reserved',
        requested,
        actual: null,
        createdAt: nowIso(),
        settledAt: null,
      };
      this.db.prepare(`
        INSERT INTO intel_budget_reservations
        (id, run_id, task_id, idempotency_key, status, tokens, searches, dollars_usd, wall_clock_sec, browser_sec, model_calls, tool_calls, actual_json, created_at)
        VALUES (?, ?, ?, ?, 'reserved', ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      `).run(reservation.id, reservation.runId, reservation.taskId, reservation.idempotencyKey, requested.tokens, requested.searches, requested.dollarsUsd, requested.wallClockSec, requested.browserSec, requested.modelCalls, requested.toolCalls, reservation.createdAt);
      this.appendEvent(input.runId, 'budget.reserved', 'Budget Ledger', `Reserved budget for ${input.idempotencyKey}.`, { reservationId: reservation.id, requested });
      return reservation;
    })();
  }

  settleBudget(reservationId: string, actualInput?: IntelBudgetAmount) {
    const settled = this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM intel_budget_reservations WHERE id = ? AND status = 'reserved'").get(reservationId);
      if (!row) return null;
      const reservation = rowToBudgetReservation(row);
      const actual = normalizeBudgetAmount(actualInput || reservation.requested);
      const dimensions = Object.keys(ZERO_BUDGET_AMOUNT) as Array<keyof Required<IntelBudgetAmount>>;
      const overages = dimensions
        .filter((dimension) => actual[dimension] > reservation.requested[dimension])
        .map((dimension) => ({
          dimension,
          requested: reservation.requested[dimension],
          actual: actual[dimension],
        }));
      if (overages.length) {
        throw Object.assign(new Error('Budget settlement exceeds the amount reserved before execution.'), {
          statusCode: 409,
          detail: { type: 'budget_settlement_exceeds_reservation', reservationId, overages },
        });
      }

      const run = this.getRun(reservation.runId);
      if (!run) return null;
      // The active reservation is still included here. Re-checking the current
      // envelope inside the same transaction guarantees that replacing it with
      // an equal-or-smaller actual amount cannot move the run beyond its caps.
      this.assertBudgetCapacity(run, ZERO_BUDGET_AMOUNT);
      const budget: IntelBudgetLedger = {
        ...run.budget,
        tokensUsed: run.budget.tokensUsed + actual.tokens,
        searchesUsed: run.budget.searchesUsed + actual.searches,
        dollarsUsedUsd: run.budget.dollarsUsedUsd + actual.dollarsUsd,
        wallClockUsedSec: run.budget.wallClockUsedSec + actual.wallClockSec,
        browserUsedSec: run.budget.browserUsedSec + actual.browserSec,
        modelCalls: run.budget.modelCalls + actual.modelCalls,
        toolCalls: run.budget.toolCalls + actual.toolCalls,
      };
      const at = nowIso();
      const update = this.db.prepare("UPDATE intel_budget_reservations SET status = 'settled', actual_json = ?, settled_at = ? WHERE id = ? AND status = 'reserved'").run(stringify(actual), at, reservationId);
      if (update.changes !== 1) return null;
      this.db.prepare('UPDATE intel_runs SET budget_json = ?, updated_at = ? WHERE id = ?').run(stringify(budget), at, reservation.runId);
      return { reservation, actual };
    })();
    if (!settled) return null;
    this.appendEvent(settled.reservation.runId, 'budget.settled', 'Budget Ledger', `Settled budget for ${settled.reservation.idempotencyKey}.`, { reservationId, actual: settled.actual });
    return rowToBudgetReservation(this.db.prepare('SELECT * FROM intel_budget_reservations WHERE id = ?').get(reservationId));
  }

  releaseBudget(reservationId: string, reason = 'released') {
    const row = this.db.prepare("SELECT * FROM intel_budget_reservations WHERE id = ? AND status = 'reserved'").get(reservationId);
    if (!row) return null;
    const reservation = rowToBudgetReservation(row);
    const at = nowIso();
    this.db.prepare("UPDATE intel_budget_reservations SET status = 'released', settled_at = ?, actual_json = ? WHERE id = ? AND status = 'reserved'").run(at, stringify({ reason }), reservationId);
    this.appendEvent(reservation.runId, 'budget.released', 'Budget Ledger', `Released budget for ${reservation.idempotencyKey}.`, { reservationId, reason });
    return rowToBudgetReservation(this.db.prepare('SELECT * FROM intel_budget_reservations WHERE id = ?').get(reservationId));
  }

  listBudgetReservations(runId: string) {
    return this.db.prepare('SELECT * FROM intel_budget_reservations WHERE run_id = ? ORDER BY created_at').all(runId).map(rowToBudgetReservation);
  }

  savePlan(planInput: Omit<InvestigationPlan, 'id' | 'version' | 'status' | 'planHash' | 'createdAt' | 'updatedAt'> & { version?: number }) {
    const run = this.getRun(planInput.runId);
    if (!run) throw Object.assign(new Error('Intel run not found.'), { statusCode: 404 });
    validatePlanTaskDag(planInput.tasks);
    const priorPlanRow = this.db.prepare('SELECT * FROM intel_plans WHERE run_id = ? ORDER BY version DESC LIMIT 1').get(planInput.runId);
    const priorPlan = priorPlanRow ? rowToPlan(priorPlanRow) : null;
    const at = nowIso();
    const version = planInput.version || run.planVersion + 1;
    const plan: InvestigationPlan = {
      ...planInput,
      id: id('iplan'),
      version,
      status: 'awaiting_approval',
      planHash: sha256({ ...planInput, version }),
      approvedAt: null,
      approvedBy: null,
      rejectionReason: null,
      createdAt: at,
      updatedAt: at,
    };
    this.db.transaction(() => {
      if (priorPlan?.status === 'accepted') {
        this.db.prepare("UPDATE intel_tasks SET status = 'cancelled', updated_at = ? WHERE run_id = ? AND status = 'queued'").run(at, plan.runId);
      }
      this.db.prepare("UPDATE intel_plans SET status = 'superseded', updated_at = ? WHERE run_id = ? AND status IN ('draft','awaiting_approval','accepted')").run(at, plan.runId);
      this.db.prepare('INSERT INTO intel_plans (id, run_id, version, status, plan_hash, plan_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(plan.id, plan.runId, plan.version, plan.status, plan.planHash, stringify(plan), at, at);
      this.db.prepare("UPDATE intel_runs SET status = 'awaiting_plan_approval', active_stage = 'plan_review', plan_version = ?, updated_at = ? WHERE id = ?").run(version, at, plan.runId);
      this.db.prepare("UPDATE intel_stages SET status = 'completed', completed_at = ? WHERE run_id = ? AND stage_id IN ('intake','vanguard_recon','specialist_planning')").run(at, plan.runId);
      this.db.prepare("UPDATE intel_stages SET status = 'running', started_at = COALESCE(started_at, ?) WHERE run_id = ? AND stage_id = 'plan_review'").run(at, plan.runId);
    })();
    if (priorPlan?.status === 'accepted') {
      this.appendEvent(plan.runId, 'plan.revision_started', 'local-operator', `Paused active execution and cancelled unleased work for plan revision v${version}.`, { priorPlanId: priorPlan.id, priorVersion: priorPlan.version });
    }
    this.createArtifact({ runId: plan.runId, kind: 'plan', title: `Investigation Plan v${version}`, summary: plan.summary, payload: plan, sourceRefs: [{ planId: plan.id }], citations: [], sensitivity: 'internal' });
    this.appendEvent(plan.runId, 'plan.awaiting_approval', 'ALCO/Nexus', `Investigation plan v${version} is ready for review.`, { planId: plan.id, version, planHash: plan.planHash });
    return plan;
  }

  approvePlan(runId: string, approvedBy = 'local-operator') {
    const row = this.db.prepare("SELECT * FROM intel_plans WHERE run_id = ? AND status = 'awaiting_approval' ORDER BY version DESC LIMIT 1").get(runId);
    if (!row) throw Object.assign(new Error('No plan is awaiting approval.'), { statusCode: 409 });
    const plan = rowToPlan(row);
    const at = nowIso();
    const accepted: InvestigationPlan = { ...plan, status: 'accepted', approvedAt: at, approvedBy, updatedAt: at };
    this.db.transaction(() => {
      this.db.prepare("UPDATE intel_plans SET status = 'accepted', plan_json = ?, updated_at = ? WHERE id = ?").run(stringify(accepted), at, plan.id);
      this.db.prepare("UPDATE intel_runs SET status = 'running', control_directive = 'run', active_stage = 'hidden_trail', executed_plan_version = ?, accepted_plan_hash = ?, started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?").run(accepted.version, accepted.planHash, at, at, runId);
      this.db.prepare("UPDATE intel_stages SET status = 'completed', completed_at = ? WHERE run_id = ? AND stage_id = 'plan_review'").run(at, runId);
      this.db.prepare("UPDATE intel_stages SET status = 'running', started_at = COALESCE(started_at, ?) WHERE run_id = ? AND stage_id = 'hidden_trail'").run(at, runId);
    })();
    const hiddenTrailTask = this.enqueueTask({
      runId,
      branchId: 'main',
      stageId: 'hidden_trail',
      agentName: 'ALCO Hidden Trail',
      objective: 'Use the full five-minute budget to produce rival hypotheses, suspicious absences, obscure source pivots, terminology variants, expected evidence, and falsifiers.',
      evidenceGap: 'Unknown or difficult-to-find evidence paths in the accepted plan.',
      expectedArtifact: 'HiddenTrailMemo',
      allowedTools: ['read_shared_state', 'search_web_batch'],
      modelClass: 'extended',
      budgets: { tokenBudget: 20_000, searchBudget: 5, dollarBudgetUsd: 3, wallClockSec: 300, browserSec: 0 },
      dependencies: [],
      stopConditions: ['300-second deliberation budget completed', 'Run cancelled', 'Safety policy blocked'],
      priority: 100,
      idempotencyKey: `${runId}:hidden-trail:v${plan.version}`,
      maxAttempts: 2,
    });
    const taskMap = new Map<string, IntelTask>();
    accepted.tasks.forEach((task, index) => {
      const queued = this.enqueueTask({
        runId,
        branchId: 'main',
        stageId: task.stageId,
        agentName: task.agentName,
        objective: task.objective,
        evidenceGap: task.evidenceGap,
        expectedArtifact: task.expectedArtifact,
        allowedTools: task.allowedTools,
        modelClass: 'extended',
        budgets: task.budget,
        dependencies: [hiddenTrailTask.id],
        stopConditions: task.stopConditions,
        priority: 80 - index,
        idempotencyKey: `${runId}:plan:${accepted.version}:${task.id}`,
        maxAttempts: 3,
      });
      taskMap.set(task.id, queued);
    });
    accepted.tasks.forEach((task) => {
      const queued = taskMap.get(task.id)!;
      const dependencies = [hiddenTrailTask.id, ...(task.dependencies || []).map((dependency) => taskMap.get(dependency)!.id)];
      this.db.prepare('UPDATE intel_tasks SET dependencies_json = ?, updated_at = ? WHERE id = ?').run(stringify(dependencies), nowIso(), queued.id);
    });
    this.appendEvent(runId, 'plan.accepted', approvedBy, `Accepted investigation plan v${plan.version}.`, { planId: plan.id, planHash: plan.planHash });
    return accepted;
  }

  rejectPlan(runId: string, reason = '') {
    const row = this.db.prepare("SELECT * FROM intel_plans WHERE run_id = ? AND status = 'awaiting_approval' ORDER BY version DESC LIMIT 1").get(runId);
    if (!row) throw Object.assign(new Error('No plan is awaiting approval.'), { statusCode: 409 });
    const plan = rowToPlan(row);
    const at = nowIso();
    const rejected: InvestigationPlan = { ...plan, status: 'rejected', rejectionReason: reason || null, updatedAt: at };
    this.db.transaction(() => {
      this.db.prepare("UPDATE intel_plans SET status = 'rejected', plan_json = ?, updated_at = ? WHERE id = ?").run(stringify(rejected), at, plan.id);
      this.db.prepare("UPDATE intel_runs SET status = 'cancelled', control_directive = 'cancel', finished_at = ?, updated_at = ? WHERE id = ?").run(at, at, runId);
      this.db.prepare("UPDATE intel_stages SET status = 'cancelled' WHERE run_id = ? AND status IN ('pending','ready','running')").run(runId);
    })();
    this.appendEvent(runId, 'plan.rejected', 'local-operator', `Rejected investigation plan v${plan.version}.${reason ? ` ${reason}` : ''}`, { planId: plan.id, reason });
    return rejected;
  }

  enqueueTask(input: Omit<IntelTask, 'id' | 'status' | 'attempt' | 'leaseOwner' | 'leaseToken' | 'heartbeatAt' | 'leaseExpiresAt' | 'failure' | 'createdAt' | 'updatedAt'>) {
    const existing = this.db.prepare('SELECT * FROM intel_tasks WHERE idempotency_key = ?').get(input.idempotencyKey);
    if (existing) return rowToTask(existing);
    const at = nowIso();
    const taskId = id('itask');
    this.db.prepare(`
      INSERT INTO intel_tasks
      (id, run_id, branch_id, stage_id, agent_name, objective, evidence_gap, expected_artifact, allowed_tools_json, model_class, budgets_json, dependencies_json, stop_conditions_json, status, priority, idempotency_key, attempt, max_attempts, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, 0, ?, ?, ?)
    `).run(taskId, input.runId, input.branchId, input.stageId, input.agentName, input.objective, input.evidenceGap, input.expectedArtifact, stringify(input.allowedTools), input.modelClass, stringify(input.budgets), stringify(input.dependencies), stringify(input.stopConditions), input.priority, input.idempotencyKey, input.maxAttempts, at, at);
    this.appendEvent(input.runId, 'task.queued', input.agentName, input.objective, { taskId, stageId: input.stageId, expectedArtifact: input.expectedArtifact });
    return this.getTask(taskId)!;
  }

  getTask(taskId: string) {
    const row = this.db.prepare('SELECT * FROM intel_tasks WHERE id = ?').get(taskId);
    return row ? rowToTask(row) : null;
  }

  claimTask(workerId: string, allowedStages: IntelStageId[] = [], leaseTtlSec = 30) {
    const claimed = this.db.transaction(() => {
      this.reclaimExpiredLeases();
      const rows = this.db.prepare(`
        SELECT t.* FROM intel_tasks t
        JOIN intel_runs r ON r.id = t.run_id
        WHERE t.status = 'queued' AND r.status IN ('running','recovering') AND COALESCE(r.control_directive, 'run') = 'run'
        ORDER BY t.priority DESC, t.created_at ASC LIMIT 200
      `).all();
      const candidate = rows.map(rowToTask).find((task) => {
        if (allowedStages.length && !allowedStages.includes(task.stageId)) return false;
        return task.dependencies.every((dependencyId) => this.db.prepare("SELECT 1 FROM intel_tasks WHERE id = ? AND status = 'completed'").get(dependencyId));
      });
      if (!candidate) return null;
      const at = nowIso();
      const token = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + Math.max(5, leaseTtlSec) * 1_000).toISOString();
      const result = this.db.prepare("UPDATE intel_tasks SET status = 'leased', lease_owner = ?, lease_token = ?, heartbeat_at = ?, lease_expires_at = ?, attempt = attempt + 1, updated_at = ? WHERE id = ? AND status = 'queued'").run(workerId, token, at, expiresAt, at, candidate.id);
      if (result.changes !== 1) return null;
      return this.getTask(candidate.id);
    })();
    if (claimed) this.appendEvent(claimed.runId, 'task.leased', workerId, `Leased ${claimed.agentName}: ${claimed.objective}`, { taskId: claimed.id, leaseExpiresAt: claimed.leaseExpiresAt, attempt: claimed.attempt });
    return claimed;
  }

  heartbeatTask(taskId: string, leaseToken: string, leaseTtlSec = 30) {
    const previous = this.getTask(taskId);
    const at = nowIso();
    const expiresAt = new Date(Date.now() + Math.max(5, leaseTtlSec) * 1_000).toISOString();
    const result = this.db.prepare("UPDATE intel_tasks SET status = 'running', heartbeat_at = ?, lease_expires_at = ?, updated_at = ? WHERE id = ? AND lease_token = ? AND status IN ('leased','running')").run(at, expiresAt, at, taskId, leaseToken);
    const task = result.changes === 1 ? this.getTask(taskId) : null;
    if (task && previous?.status === 'leased') this.appendEvent(task.runId, 'task.running', task.leaseOwner || 'worker', `${task.agentName} started execution.`, { taskId: task.id, attempt: task.attempt });
    if (!task) return null;
    const run = this.getRun(task.runId);
    return { task, directive: run?.controlDirective || 'run' };
  }

  pauseTask(taskId: string, leaseToken: string, continuation: Record<string, unknown> = {}) {
    const task = this.getTask(taskId);
    if (!task) return null;
    const at = nowIso();
    const result = this.db.prepare("UPDATE intel_tasks SET status = 'paused', lease_owner = NULL, lease_token = NULL, heartbeat_at = NULL, lease_expires_at = NULL, continuation_json = ?, updated_at = ? WHERE id = ? AND lease_token = ? AND status IN ('leased','running')").run(stringify(continuation), at, taskId, leaseToken);
    if (result.changes !== 1) return null;
    this.appendEvent(task.runId, 'task.paused', task.agentName, `${task.agentName} checkpointed at a pause boundary.`, { taskId, continuation });
    const activeWorkers = Number((this.db.prepare("SELECT COUNT(*) AS value FROM intel_tasks WHERE run_id = ? AND status IN ('leased','running')").get(task.runId) as any)?.value || 0);
    if (!activeWorkers && this.getRun(task.runId)?.status === 'pausing') {
      this.db.prepare("UPDATE intel_runs SET status = 'paused', updated_at = ? WHERE id = ?").run(at, task.runId);
      this.appendEvent(task.runId, 'run.paused', 'Intel Runtime', 'All active workers reached safe pause boundaries.', { controlDirective: 'pause' });
    }
    return this.getTask(taskId);
  }

  completeTask(taskId: string, leaseToken: string, artifactIds: string[] = []) {
    const task = this.getTask(taskId);
    if (!task) return null;
    const at = nowIso();
    const result = this.db.prepare("UPDATE intel_tasks SET status = 'completed', lease_owner = NULL, lease_token = NULL, heartbeat_at = NULL, lease_expires_at = NULL, failure_json = NULL, updated_at = ? WHERE id = ? AND lease_token = ? AND status IN ('leased','running')").run(at, taskId, leaseToken);
    if (result.changes !== 1) return null;
    this.appendEvent(task.runId, 'task.completed', task.agentName, `${task.expectedArtifact} completed.`, { taskId, artifactIds });
    this.refreshStageProjection(task.runId, task.stageId);
    return this.getTask(taskId);
  }

  failTask(taskId: string, leaseToken: string, failure: IntelFailureRecord) {
    const task = this.getTask(taskId);
    if (!task) return null;
    const retry = failure.retryable && task.attempt < task.maxAttempts;
    const status = retry ? 'queued' : 'failed';
    const at = nowIso();
    const result = this.db.prepare('UPDATE intel_tasks SET status = ?, lease_owner = NULL, lease_token = NULL, heartbeat_at = NULL, lease_expires_at = NULL, failure_json = ?, updated_at = ? WHERE id = ? AND lease_token = ?').run(status, stringify(failure), at, taskId, leaseToken);
    if (result.changes !== 1) return null;
    this.appendEvent(task.runId, retry ? 'task.retry_queued' : 'task.failed', task.agentName, failure.message, { taskId, failure, attempt: task.attempt });
    if (!retry) this.refreshStageProjection(task.runId, task.stageId);
    return this.getTask(taskId);
  }

  private refreshStageProjection(runId: string, stageId: IntelStageId) {
    const counts = this.db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status IN ('queued','leased','running','paused') THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
      FROM intel_tasks WHERE run_id = ? AND stage_id = ?
    `).get(runId, stageId) as any;
    if (!counts?.total || Number(counts.active || 0) > 0) return;
    const at = nowIso();
    const stageStatus: IntelStage['status'] = Number(counts.failed || 0) > 0 ? 'blocked' : 'completed';
    this.db.prepare('UPDATE intel_stages SET status = ?, completed_at = CASE WHEN ? = \'completed\' THEN ? ELSE completed_at END WHERE run_id = ? AND stage_id = ?').run(stageStatus, stageStatus, at, runId, stageId);
    if (stageStatus === 'completed') {
      const next = INTEL_STAGE_BLUEPRINT.find((stage) => stage.dependencies.includes(stageId));
      if (next) {
        const dependenciesComplete = next.dependencies.every((dependency) => Boolean(this.db.prepare("SELECT 1 FROM intel_stages WHERE run_id = ? AND stage_id = ? AND status = 'completed'").get(runId, dependency)));
        if (dependenciesComplete) {
          this.db.prepare("UPDATE intel_stages SET status = 'ready' WHERE run_id = ? AND stage_id = ? AND status = 'pending'").run(runId, next.id);
          this.db.prepare('UPDATE intel_runs SET active_stage = ?, updated_at = ? WHERE id = ?').run(next.id, at, runId);
        }
      }
    }
    this.appendEvent(runId, `stage.${stageStatus}`, 'Lease Scheduler', `${stageId} is ${stageStatus}.`, { stageId });
  }

  reclaimExpiredLeases() {
    const at = nowIso();
    return this.db.prepare(`
      UPDATE intel_tasks SET
        status = CASE WHEN attempt < max_attempts THEN 'queued' ELSE 'failed' END,
        failure_json = CASE WHEN attempt < max_attempts THEN failure_json ELSE ? END,
        lease_owner = NULL, lease_token = NULL, heartbeat_at = NULL, lease_expires_at = NULL, updated_at = ?
      WHERE status IN ('leased','running') AND lease_expires_at IS NOT NULL AND lease_expires_at < ?
    `).run(stringify({ type: 'timeout', message: 'Worker lease expired.', retryable: false }), at, at).changes;
  }

  createCheckpoint(input: Omit<IntelCheckpoint, 'id' | 'sequence' | 'createdAt'>) {
    const sequence = Number((this.db.prepare('SELECT COALESCE(MAX(sequence), 0) AS value FROM intel_checkpoints WHERE run_id = ?').get(input.runId) as any)?.value || 0) + 1;
    const checkpoint: IntelCheckpoint = { ...input, id: id('icp'), sequence, createdAt: nowIso() };
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO intel_checkpoints (id, run_id, stage_id, sequence, state_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(checkpoint.id, checkpoint.runId, checkpoint.stageId, checkpoint.sequence, stringify({ blackboard: checkpoint.blackboard, meaningState: checkpoint.meaningState, jepaState: checkpoint.jepaState, budget: checkpoint.budget, browserState: checkpoint.browserState, providerState: checkpoint.providerState }), checkpoint.createdAt);
      this.db.prepare('UPDATE intel_stages SET checkpoint_id = ? WHERE run_id = ? AND stage_id = ?').run(checkpoint.id, checkpoint.runId, checkpoint.stageId);
    })();
    this.appendEvent(input.runId, 'checkpoint.created', 'Intel Runtime', `Checkpoint ${sequence} saved for ${input.stageId}.`, { checkpointId: checkpoint.id, sequence });
    return checkpoint;
  }

  createArtifact(input: Omit<RunArtifact, 'id' | 'contentHash' | 'createdAt'>) {
    const run = this.getRun(input.runId);
    if (!run) throw Object.assign(new Error('Intel run not found.'), { statusCode: 404 });
    if (run.status === 'cancelled' || run.controlDirective === 'cancel') throw Object.assign(new Error('Cannot create artifacts after run cancellation.'), { statusCode: 409 });
    const artifact: RunArtifact = { ...input, id: id('iart'), contentHash: sha256(input.payload), createdAt: nowIso() };
    this.db.prepare('INSERT INTO intel_artifacts (id, run_id, task_id, kind, title, summary, payload_json, citations_json, source_refs_json, content_hash, sensitivity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(artifact.id, artifact.runId, artifact.taskId || null, artifact.kind, artifact.title, artifact.summary, stringify(artifact.payload), stringify(artifact.citations || []), stringify(artifact.sourceRefs || []), artifact.contentHash, artifact.sensitivity, artifact.createdAt);
    this.appendEvent(artifact.runId, 'artifact.created', 'Intel Runtime', `Artifact created: ${artifact.title}`, { artifactId: artifact.id, kind: artifact.kind, taskId: artifact.taskId });
    return artifact;
  }

  saveReasoningSnapshot(input: Omit<InvestigationIR, 'id' | 'revision' | 'createdAt'> & { revision?: number }) {
    const latest = this.db.prepare('SELECT MAX(revision) AS value FROM intel_reasoning_snapshots WHERE run_id = ?').get(input.runId) as any;
    const revision = input.revision || Number(latest?.value || 0) + 1;
    const ir: InvestigationIR = { ...input, id: id('iir'), revision, createdAt: nowIso() };
    const contentHash = sha256(ir);
    this.db.prepare('INSERT INTO intel_reasoning_snapshots (id, run_id, stage_id, revision, ir_json, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(ir.id, ir.runId, this.getRun(ir.runId)?.activeStage || 'intake', ir.revision, stringify(ir), contentHash, ir.createdAt);
    this.createArtifact({ runId: ir.runId, kind: 'reasoning_ir', title: `ALCO V4 Reasoning IR r${revision}`, summary: `Reasoning compiler snapshot r${revision}.`, payload: ir, citations: [], sourceRefs: [{ reasoningSnapshotId: ir.id }], sensitivity: 'internal' });
    this.appendEvent(ir.runId, 'reasoning_ir.saved', 'ALCO V4 Compiler', `Saved reasoning IR revision ${revision}.`, { reasoningSnapshotId: ir.id, revision });
    return ir;
  }

  getLatestReasoningSnapshot(runId: string): InvestigationIR | null {
    const row = this.db.prepare('SELECT * FROM intel_reasoning_snapshots WHERE run_id = ? ORDER BY revision DESC LIMIT 1').get(runId) as any;
    return row ? parseJson<InvestigationIR>(row.ir_json, null as unknown as InvestigationIR) : null;
  }

  saveClaimValidationReport(input: Omit<ClaimValidationReport, 'generatedAt'> & { generatedAt?: string }) {
    const report: ClaimValidationReport = { ...input, generatedAt: input.generatedAt || nowIso() };
    this.createArtifact({
      runId: report.runId,
      kind: 'validation_report',
      title: `Claim Linter Report r${report.revision}`,
      summary: report.passed ? 'Claim and citation validation passed.' : 'Claim and citation validation blocked finalization.',
      payload: report,
      citations: [],
      sourceRefs: [{ revision: report.revision, passed: report.passed }],
      sensitivity: 'internal',
    });
    this.appendEvent(report.runId, report.passed ? 'claim_linter.passed' : 'claim_linter.blocked', 'Claim Linter', report.passed ? 'Final claims are citation-bound.' : 'Final claims require repair before finalization.', report as unknown as Record<string, unknown>);
    return report;
  }

  getLatestValidationReport(runId: string): ClaimValidationReport | null {
    const row = this.db.prepare("SELECT payload_json FROM intel_artifacts WHERE run_id = ? AND kind = 'validation_report' ORDER BY created_at DESC LIMIT 1").get(runId) as any;
    return row ? parseJson<ClaimValidationReport>(row.payload_json, null as unknown as ClaimValidationReport) : null;
  }

  upsertSourceAuthorityProfile(input: Omit<SourceAuthorityProfile, 'id' | 'version' | 'createdAt'> & { id?: string; version?: number }) {
    const latest = this.db.prepare('SELECT MAX(version) AS value FROM intel_source_atlas WHERE claim_type = ? AND domain = ? AND jurisdiction = ?').get(input.claimType, input.domain, input.jurisdiction) as any;
    const profile: SourceAuthorityProfile = { ...input, id: input.id || id('isa'), version: input.version || Number(latest?.value || 0) + 1, createdAt: nowIso() };
    this.db.prepare('INSERT INTO intel_source_atlas (id, version, claim_type, domain, jurisdiction, status, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(profile.id, profile.version, profile.claimType, profile.domain, profile.jurisdiction, profile.status, stringify(profile), profile.createdAt);
    return profile;
  }

  listSourceAuthorityProfiles(filters: { claimType?: string; domain?: string; status?: string } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.claimType) { clauses.push('claim_type = ?'); params.push(filters.claimType); }
    if (filters.domain) { clauses.push('domain = ?'); params.push(filters.domain); }
    if (filters.status) { clauses.push('status = ?'); params.push(filters.status); }
    return this.db.prepare(`SELECT payload_json FROM intel_source_atlas ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY claim_type, domain, jurisdiction, version DESC`).all(...params)
      .map((row: any) => parseJson<SourceAuthorityProfile>(row.payload_json, null as unknown as SourceAuthorityProfile)).filter(Boolean);
  }

  upsertEvidenceCache(input: {
    canonicalEntityKey: string;
    sourceLocator: string;
    contentHash: string;
    authorityScore: number;
    sensitivity: RunArtifact['sensitivity'];
    authenticationClass: 'public' | 'authenticated' | 'sensitive';
    payload: unknown;
    capturedAt?: string;
    expiresAt?: string | null;
    originRunId?: string | null;
    originTaskId?: string | null;
  }) {
    const cacheId = id('iec');
    const capturedAt = input.capturedAt || nowIso();
    this.db.prepare(`
      INSERT INTO intel_evidence_cache (id, canonical_entity_key, source_locator, content_hash, authority_score, sensitivity, authentication_class, payload_json, captured_at, expires_at, origin_run_id, origin_task_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(canonical_entity_key, source_locator, content_hash) DO UPDATE SET authority_score = excluded.authority_score, payload_json = excluded.payload_json, expires_at = excluded.expires_at
    `).run(cacheId, input.canonicalEntityKey, input.sourceLocator, input.contentHash, input.authorityScore, input.sensitivity, input.authenticationClass, stringify(input.payload), capturedAt, input.expiresAt || null, input.originRunId || null, input.originTaskId || null);
    return this.db.prepare('SELECT * FROM intel_evidence_cache WHERE canonical_entity_key = ? AND source_locator = ? AND content_hash = ?').get(input.canonicalEntityKey, input.sourceLocator, input.contentHash);
  }

  listEvidenceCache(entityKey: string) {
    return this.db.prepare(`
      SELECT * FROM intel_evidence_cache
      WHERE canonical_entity_key = ?
        AND invalidated_at IS NULL
        AND (expires_at IS NULL OR expires_at > datetime('now'))
      ORDER BY captured_at DESC
    `).all(entityKey) as Array<Record<string, unknown>>;
  }

  invalidateEvidenceCache(cacheId: string, reason: string) {
    const at = nowIso();
    this.db.prepare('UPDATE intel_evidence_cache SET invalidated_at = ?, invalidation_reason = ? WHERE id = ?').run(at, reason, cacheId);
    return this.db.prepare('SELECT * FROM intel_evidence_cache WHERE id = ?').get(cacheId) as Record<string, unknown> | undefined;
  }

  saveRoutingDecision(input: Omit<RoutingDecision, 'id'> & { id?: string }) {
    const at = nowIso();
    const decision: RoutingDecision = { ...input, id: input.id || id('ird') };
    this.db.prepare(`
      INSERT INTO intel_routing_decisions (id, run_id, specialist, activated, expected_value, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET activated = excluded.activated, expected_value = excluded.expected_value, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(decision.id, decision.runId, decision.specialist, decision.activated ? 1 : 0, decision.expectedValue, stringify(decision), at, at);
    return decision;
  }

  recordModelPerformance(profile: ModelPerformanceProfile) {
    this.db.prepare(`
      INSERT INTO intel_model_performance (route, task_class, observations, payload_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(route, task_class) DO UPDATE SET observations = excluded.observations, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(profile.route, profile.taskClass, profile.observations, stringify(profile), profile.updatedAt || nowIso());
    return profile;
  }

  saveEvaluationCase(input: Omit<EvaluationCase, 'id'> & { id?: string }) {
    const at = nowIso();
    const value: EvaluationCase = { ...input, id: input.id || id('iecse') };
    this.db.prepare(`
      INSERT INTO intel_evaluation_cases (id, name, category, payload_json, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, category = excluded.category, payload_json = excluded.payload_json, active = excluded.active, updated_at = excluded.updated_at
    `).run(value.id, value.name, value.category, stringify(value), value.active ? 1 : 0, at, at);
    return value;
  }

  saveEvaluationRun(input: Omit<EvaluationRun, 'id' | 'createdAt'> & { id?: string; createdAt?: string }) {
    const value: EvaluationRun = { ...input, id: input.id || id('ierun'), createdAt: input.createdAt || nowIso() };
    this.db.prepare('INSERT INTO intel_evaluation_runs (id, case_id, runtime, status, payload_json, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(value.id, value.caseId, value.runtime, value.status, stringify(value), value.createdAt, value.completedAt || null);
    return value;
  }

  listEvaluationCases(filters: { activeOnly?: boolean; category?: string } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.activeOnly) clauses.push('active = 1');
    if (filters.category) { clauses.push('category = ?'); params.push(filters.category); }
    return this.db.prepare(`SELECT * FROM intel_evaluation_cases ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY category, name`).all(...params).map(rowToBenchmarkCase);
  }

  saveBenchmarkCase(input: BenchmarkCase) {
    const at = nowIso();
    const value: BenchmarkCase = {
      ...input,
      id: input.id || id('bcase'),
      active: input.active !== false,
      createdAt: input.createdAt || at,
      updatedAt: at,
    };
    this.db.prepare(`
      INSERT INTO intel_evaluation_cases (id, name, category, payload_json, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, category = excluded.category, payload_json = excluded.payload_json, active = excluded.active, updated_at = excluded.updated_at
    `).run(value.id, value.name, value.category, stringify(value), value.active ? 1 : 0, value.createdAt, value.updatedAt);
    return value;
  }

  saveCognitiveStateJob(input: Omit<CognitiveStateJob, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string; updatedAt?: string }) {
    const at = nowIso();
    const job: CognitiveStateJob = {
      ...input,
      id: input.id || id('cogjob'),
      createdAt: input.createdAt || at,
      updatedAt: input.updatedAt || at,
    };
    this.db.prepare(`
      INSERT INTO intel_cognitive_state_jobs (id, run_id, event_id, stage, status, priority, payload_json, result_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, result_json = excluded.result_json, updated_at = excluded.updated_at
    `).run(job.id, job.runId, job.eventId || null, job.stage, job.status, job.priority, stringify(job.payload), stringify(job.result || null), job.createdAt, job.updatedAt);
    return job;
  }

  listCognitiveStateJobs(runId: string) {
    return this.db.prepare('SELECT * FROM intel_cognitive_state_jobs WHERE run_id = ? ORDER BY priority DESC, created_at').all(runId).map(rowToCognitiveStateJob);
  }

  saveV4SupervisorSnapshot(input: CognitiveSupervisorSnapshot) {
    const snapshot: CognitiveSupervisorSnapshot = {
      ...input,
      createdAt: input.createdAt || nowIso(),
      updatedAt: input.updatedAt || nowIso(),
    };
    this.db.prepare(`
      INSERT INTO intel_v4_supervisor_snapshots (id, run_id, revision, mode, status, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, revision) DO UPDATE SET mode = excluded.mode, status = excluded.status, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(snapshot.id, snapshot.runId, snapshot.revision, snapshot.mode, snapshot.status, stringify(snapshot), snapshot.createdAt, snapshot.updatedAt);
    this.createArtifact({
      runId: snapshot.runId,
      kind: 'v4_supervisor_snapshot',
      title: `V4 Cognitive Supervisor r${snapshot.revision}`,
      summary: `Processed ${snapshot.processedEventCount} event(s); ${snapshot.validation?.passed ? 'Claim Linter passed' : 'Claim Linter needs review'}.`,
      payload: snapshot,
      citations: [],
      sourceRefs: [{ supervisorSnapshotId: snapshot.id, revision: snapshot.revision }],
      sensitivity: 'internal',
    });
    this.appendEvent(snapshot.runId, 'v4.supervisor.saved', 'Cognitive State Supervisor', `Saved V4 supervisor snapshot r${snapshot.revision}.`, { snapshotId: snapshot.id, revision: snapshot.revision, status: snapshot.status });
    return snapshot;
  }

  getLatestV4SupervisorSnapshot(runId: string): CognitiveSupervisorSnapshot | null {
    const row = this.db.prepare('SELECT * FROM intel_v4_supervisor_snapshots WHERE run_id = ? ORDER BY revision DESC LIMIT 1').get(runId);
    return row ? rowToV4SupervisorSnapshot(row) : null;
  }

  saveV4Comparison(input: V4ComparisonRun) {
    this.db.prepare(`
      INSERT INTO intel_v4_comparisons (id, run_id, mode, task_class, recommendation, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET recommendation = excluded.recommendation, payload_json = excluded.payload_json
    `).run(input.id, input.runId, input.mode, input.taskClass, input.recommendation, stringify(input), input.createdAt);
    this.createArtifact({
      runId: input.runId,
      kind: 'v4_comparison',
      title: `V3 Pro vs V4 Preview — ${input.taskClass}`,
      summary: `${input.recommendation}; overall delta ${(input.deltas.overallDelta * 100).toFixed(1)} pts.`,
      payload: input,
      citations: [],
      sourceRefs: [{ comparisonId: input.id, taskClass: input.taskClass }],
      sensitivity: 'internal',
    });
    this.appendEvent(input.runId, 'v4.comparison.saved', 'V4 Benchmark Engine', `Saved V3/V4 comparison: ${input.recommendation}.`, { comparisonId: input.id, recommendation: input.recommendation, deltas: input.deltas });
    return input;
  }

  getLatestV4Comparison(runId: string): V4ComparisonRun | null {
    const row = this.db.prepare('SELECT * FROM intel_v4_comparisons WHERE run_id = ? ORDER BY created_at DESC LIMIT 1').get(runId);
    return row ? rowToV4Comparison(row) : null;
  }

  getV4Comparison(comparisonId: string): V4ComparisonRun | null {
    const row = this.db.prepare('SELECT * FROM intel_v4_comparisons WHERE id = ?').get(comparisonId);
    return row ? rowToV4Comparison(row) : null;
  }

  listV4Comparisons(filters: { runId?: string; taskClass?: string; limit?: number } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.runId) { clauses.push('run_id = ?'); params.push(filters.runId); }
    if (filters.taskClass) { clauses.push('task_class = ?'); params.push(filters.taskClass); }
    params.push(Math.max(1, Math.min(Number(filters.limit || 200), 2_000)));
    return this.db.prepare(`SELECT * FROM intel_v4_comparisons ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`).all(...params).map(rowToV4Comparison);
  }

  saveBenchmarkResult(input: BenchmarkResult) {
    this.db.prepare(`
      INSERT INTO intel_benchmark_results (id, case_id, run_id, comparison_id, status, recommendation, payload_json, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, recommendation = excluded.recommendation, payload_json = excluded.payload_json, completed_at = excluded.completed_at
    `).run(input.id, input.caseId, input.runId || null, input.comparisonId || null, input.status, input.recommendation, stringify(input), input.createdAt, input.completedAt || null);
    if (input.runId) {
      this.createArtifact({
        runId: input.runId,
        kind: 'benchmark_result',
        title: `V4 Benchmark Result — ${input.caseId}`,
        summary: input.summary,
        payload: input,
        citations: [],
        sourceRefs: [{ benchmarkResultId: input.id, caseId: input.caseId, comparisonId: input.comparisonId || null }],
        sensitivity: 'internal',
      });
      this.appendEvent(input.runId, 'benchmark.result.saved', 'V4 Benchmark Engine', input.summary, { benchmarkResultId: input.id, caseId: input.caseId, recommendation: input.recommendation });
    }
    return input;
  }

  listBenchmarkResults(filters: { caseId?: string; runId?: string; limit?: number } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.caseId) { clauses.push('case_id = ?'); params.push(filters.caseId); }
    if (filters.runId) { clauses.push('run_id = ?'); params.push(filters.runId); }
    params.push(Math.max(1, Math.min(Number(filters.limit || 500), 5_000)));
    return this.db.prepare(`SELECT * FROM intel_benchmark_results ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`).all(...params).map(rowToBenchmarkResult);
  }

  saveBrowserAdapterHealth(health: BrowserAdapterHealth) {
    this.db.prepare(`
      INSERT INTO intel_browser_adapter_health (provider, selector_version, status, consecutive_failures, payload_json, last_checked_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider) DO UPDATE SET selector_version = excluded.selector_version, status = excluded.status, consecutive_failures = excluded.consecutive_failures, payload_json = excluded.payload_json, last_checked_at = excluded.last_checked_at
    `).run(health.provider, health.selectorVersion, health.status, health.consecutiveFailures, stringify(health), health.lastCheckedAt);
    return health;
  }

  listBrowserAdapterHealth() {
    return this.db.prepare('SELECT payload_json FROM intel_browser_adapter_health ORDER BY provider').all()
      .map((row: any) => parseJson<BrowserAdapterHealth>(row.payload_json, null as unknown as BrowserAdapterHealth)).filter(Boolean);
  }

  beginBrowserPromptAttempt(input: { profileId: string; runId?: string | null; taskId?: string | null; promptHash: string; idempotencyKey: string }) {
    const duplicate = this.db.prepare("SELECT id, status FROM intel_browser_prompt_attempts WHERE profile_id = ? AND prompt_hash = ? AND status IN ('running','completed') ORDER BY created_at DESC LIMIT 1").get(input.profileId, input.promptHash) as any;
    if (duplicate) throw Object.assign(new Error('Duplicate provider prompt blocked by the browser broker.'), { statusCode: 409, detail: { attemptId: duplicate.id, status: duplicate.status } });
    const at = nowIso();
    const attemptId = id('ibpa');
    this.db.prepare(`
      INSERT INTO intel_browser_prompt_attempts (id, profile_id, run_id, task_id, prompt_hash, idempotency_key, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)
    `).run(attemptId, input.profileId, input.runId || null, input.taskId || null, input.promptHash, input.idempotencyKey, at, at);
    return { id: attemptId, ...input, status: 'running', createdAt: at, updatedAt: at };
  }

  finishBrowserPromptAttempt(idempotencyKey: string, status: 'completed' | 'failed' | 'cancelled') {
    const at = nowIso();
    this.db.prepare('UPDATE intel_browser_prompt_attempts SET status = ?, updated_at = ? WHERE idempotency_key = ?').run(status, at, idempotencyKey);
  }

  listBenchmarks() {
    return this.db.prepare('SELECT * FROM intel_model_benchmarks ORDER BY intelligence_score DESC NULLS LAST, display_name').all().map(rowToBenchmark);
  }

  getBenchmark(route: string) {
    const row = this.db.prepare('SELECT * FROM intel_model_benchmarks WHERE lower(route) = lower(?)').get(route);
    return row ? rowToBenchmark(row) : null;
  }

  upsertBenchmarks(records: ModelBenchmarkRecord[]) {
    const statement = this.db.prepare(`
      INSERT INTO intel_model_benchmarks
      (route, provider, model, display_name, aa_alias, index_edition, intelligence_score, source_url, retrieved_at, verification, config_label, manually_overridden, override_reason, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(route) DO UPDATE SET provider = excluded.provider, model = excluded.model, display_name = excluded.display_name, aa_alias = excluded.aa_alias, index_edition = excluded.index_edition, intelligence_score = excluded.intelligence_score, source_url = excluded.source_url, retrieved_at = excluded.retrieved_at, verification = excluded.verification, config_label = excluded.config_label, manually_overridden = excluded.manually_overridden, override_reason = excluded.override_reason, updated_at = excluded.updated_at
    `);
    this.db.transaction(() => records.forEach((record) => statement.run(record.route, record.provider, record.model, record.displayName, record.artificialAnalysisAlias || null, record.intelligenceIndexEdition || null, record.intelligenceScore ?? null, record.sourceUrl || null, record.retrievedAt || null, record.verification, record.configLabel || null, record.manuallyOverridden ? 1 : 0, record.overrideReason || null, record.updatedAt || nowIso())))();
    return records.map((record) => this.getBenchmark(record.route)!);
  }

  upsertBrowserProfile(input: Partial<BrowserAccountProfile> & Pick<BrowserAccountProfile, 'provider' | 'label'>) {
    const profileId = input.id || id('ibp');
    const existing = input.id ? this.getBrowserProfile(input.id) : null;
    const at = nowIso();
    const baseDir = godsEyeDataPath('intel-browser-profiles');
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    const directory = existing?.profileDirectory || input.profileDirectory || path.join(baseDir, profileId);
    const resolved = path.resolve(directory);
    if (!resolved.startsWith(`${baseDir}${path.sep}`)) throw Object.assign(new Error('Browser profile path must remain inside the managed profile directory.'), { statusCode: 400 });
    fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
    const capabilities = (input.capabilities || existing?.capabilities || ['public_read', 'authenticated_read', 'provider_prompt_send', 'media_capture'])
      .filter((capability) => ALLOWED_FIRST_RELEASE_CAPABILITIES.has(capability));
    const originsByProvider: Record<string, string[]> = {
      chatgpt: ['https://chatgpt.com'],
      gemini: ['https://gemini.google.com'],
      grok: ['https://grok.com', 'https://x.com'],
      social: [],
    };
    const profile: BrowserAccountProfile = {
      id: profileId,
      provider: input.provider,
      label: input.label,
      profileDirectory: resolved,
      allowedOrigins: input.allowedOrigins || existing?.allowedOrigins || originsByProvider[input.provider] || [],
      capabilities: capabilities as BrowserAccountProfile['capabilities'],
      status: input.status || existing?.status || 'disconnected',
      concurrencyLimit: 1,
      leaseOwner: existing?.leaseOwner || null,
      leaseToken: existing?.leaseToken || null,
      leaseExpiresAt: existing?.leaseExpiresAt || null,
      lastHealthCheckAt: input.lastHealthCheckAt || existing?.lastHealthCheckAt || null,
      lastError: input.lastError ?? existing?.lastError ?? null,
      createdAt: existing?.createdAt || at,
      updatedAt: at,
    };
    this.db.prepare(`
      INSERT INTO intel_browser_profiles
      (id, provider, label, profile_directory, allowed_origins_json, capabilities_json, status, concurrency_limit, lease_owner, lease_token, lease_expires_at, last_health_check_at, last_error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, label = excluded.label, allowed_origins_json = excluded.allowed_origins_json, capabilities_json = excluded.capabilities_json, status = excluded.status, last_health_check_at = excluded.last_health_check_at, last_error = excluded.last_error, updated_at = excluded.updated_at
    `).run(profile.id, profile.provider, profile.label, profile.profileDirectory, stringify(profile.allowedOrigins), stringify(profile.capabilities), profile.status, 1, profile.leaseOwner, profile.leaseToken, profile.leaseExpiresAt, profile.lastHealthCheckAt, profile.lastError, profile.createdAt, profile.updatedAt);
    return this.getBrowserProfile(profile.id)!;
  }

  getBrowserProfile(profileId: string) {
    const row = this.db.prepare('SELECT * FROM intel_browser_profiles WHERE id = ?').get(profileId);
    return row ? rowToProfile(row) : null;
  }

  listBrowserProfiles() {
    return this.db.prepare('SELECT * FROM intel_browser_profiles ORDER BY provider, label').all().map(rowToProfile);
  }

  acquireBrowserProfile(profileId: string, owner: string, ttlSec = 900) {
    const at = nowIso();
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + Math.max(30, ttlSec) * 1_000).toISOString();
    const result = this.db.prepare(`
      UPDATE intel_browser_profiles SET status = 'leased', lease_owner = ?, lease_token = ?, lease_expires_at = ?, updated_at = ?
      WHERE id = ? AND (lease_token IS NULL OR lease_expires_at < ?)
    `).run(owner, token, expiresAt, at, profileId, at);
    return result.changes === 1 ? this.getBrowserProfile(profileId) : null;
  }

  releaseBrowserProfile(profileId: string, token: string, status: BrowserAccountProfile['status'] = 'ready', error?: string) {
    const at = nowIso();
    const result = this.db.prepare('UPDATE intel_browser_profiles SET status = ?, lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, last_health_check_at = ?, last_error = ?, updated_at = ? WHERE id = ? AND lease_token = ?').run(status, at, error || null, at, profileId, token);
    return result.changes === 1 ? this.getBrowserProfile(profileId) : null;
  }

  disconnectBrowserProfile(profileId: string) {
    const at = nowIso();
    const result = this.db.prepare("UPDATE intel_browser_profiles SET status = 'disconnected', lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, last_error = NULL, updated_at = ? WHERE id = ?").run(at, profileId);
    return result.changes === 1 ? this.getBrowserProfile(profileId) : null;
  }

  saveFeedbackEvent(input: Omit<UserFeedbackEvent, 'id' | 'createdAt' | 'auditStatus'> & { id?: string; createdAt?: string; auditStatus?: UserFeedbackEvent['auditStatus'] }) {
    const value: UserFeedbackEvent = {
      ...input,
      id: input.id || id('ifdb'),
      auditStatus: input.auditStatus || 'queued',
      createdAt: input.createdAt || nowIso(),
    };
    this.db.prepare(`
      INSERT INTO intel_feedback_events
      (id, run_id, answer_id, runtime_system, rating, audit_status, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(value.id, value.runId, value.answerId, value.runtimeSystem, value.rating, value.auditStatus, stringify(value), value.createdAt);
    this.appendEvent(value.runId, 'feedback.saved', 'V4 Learning', `Saved ${value.rating} feedback for ${value.runtimeSystem.toUpperCase()} answer.`, { feedbackId: value.id, answerId: value.answerId });
    return value;
  }

  getFeedbackEvent(feedbackId: string): UserFeedbackEvent | null {
    const row = this.db.prepare('SELECT payload_json FROM intel_feedback_events WHERE id = ?').get(feedbackId) as any;
    return row ? parseJson<UserFeedbackEvent>(row.payload_json, null as unknown as UserFeedbackEvent) : null;
  }

  listFeedbackEvents(filters: { runId?: string; limit?: number } = {}) {
    const params: unknown[] = [];
    const where = filters.runId ? 'WHERE run_id = ?' : '';
    if (filters.runId) params.push(filters.runId);
    params.push(Math.max(1, Math.min(Number(filters.limit || 100), 1_000)));
    return this.db.prepare(`SELECT payload_json FROM intel_feedback_events ${where} ORDER BY created_at DESC LIMIT ?`).all(...params)
      .map((row: any) => parseJson<UserFeedbackEvent>(row.payload_json, null as unknown as UserFeedbackEvent)).filter(Boolean);
  }

  saveTechnicalAudit(input: TechnicalAuditReport) {
    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO intel_technical_audits
        (id, feedback_id, run_id, answer_id, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(feedback_id) DO UPDATE SET payload_json = excluded.payload_json
      `).run(input.id, input.feedbackId, input.runId, input.answerId, stringify(input), input.createdAt);
      const feedback = this.getFeedbackEvent(input.feedbackId);
      if (feedback) {
        const next = { ...feedback, auditStatus: 'completed' as const };
        this.db.prepare("UPDATE intel_feedback_events SET audit_status = 'completed', payload_json = ? WHERE id = ?").run(stringify(next), feedback.id);
      }
    })();
    this.appendEvent(input.runId, 'learning.audit.completed', 'V4 Technical Auditor', `Blind technical audit completed with ${input.rootCauses.length} root cause(s).`, { auditId: input.id, feedbackId: input.feedbackId });
    return input;
  }

  getTechnicalAuditByFeedback(feedbackId: string): TechnicalAuditReport | null {
    const row = this.db.prepare('SELECT payload_json FROM intel_technical_audits WHERE feedback_id = ?').get(feedbackId) as any;
    return row ? parseJson<TechnicalAuditReport>(row.payload_json, null as unknown as TechnicalAuditReport) : null;
  }

  private materializedId(prefix: string, memoryId: string, ...parts: string[]) {
    return `${prefix}_${sha256([memoryId, ...parts].join('|')).slice(0, 20)}`;
  }

  private materializeAgentMemory(memory: AgentMemory) {
    const record = buildHybridMemoryRecord(memory);
    const at = nowIso();
    this.db.prepare(`
      INSERT INTO intel_memory_documents
      (memory_id, content_hash, embedding_method, embedding_dimensions, embedding_json, tokens_json, metadata_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(memory_id) DO UPDATE SET content_hash = excluded.content_hash,
        embedding_method = excluded.embedding_method,
        embedding_dimensions = excluded.embedding_dimensions,
        embedding_json = excluded.embedding_json,
        tokens_json = excluded.tokens_json,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at
    `).run(
      memory.id,
      record.contentHash || sha256(memory.content),
      record.embedding.method,
      record.embedding.dimensions,
      stringify(record.embedding.values),
      stringify(record.tokens),
      stringify({
        layer: memory.layer,
        scopeKey: memory.scopeKey,
        domain: memory.domain || null,
        claimType: memory.claimType || null,
        extractor: 'alco_v4_unified_memory_v1',
        vectorBackend: 'sqlite-json-materialized',
        graphBackend: 'sqlite-relational-materialized',
      }),
      memory.createdAt || at,
      at,
    );
    const nodeInsert = this.db.prepare(`
      INSERT INTO intel_memory_nodes
      (id, memory_id, node_key, label, kind, weight, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(memory_id, node_key) DO UPDATE SET label = excluded.label,
        kind = excluded.kind,
        weight = excluded.weight,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `);
    for (const node of record.nodes) {
      nodeInsert.run(
        this.materializedId('imnode', memory.id, node.id),
        memory.id,
        node.id,
        node.label,
        node.kind,
        node.weight,
        stringify(node),
        memory.createdAt || at,
        at,
      );
    }
    const edgeInsert = this.db.prepare(`
      INSERT INTO intel_memory_edges
      (id, memory_id, source_node_key, target_node_key, relation, weight, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(memory_id, source_node_key, target_node_key, relation) DO UPDATE SET
        weight = excluded.weight,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `);
    for (const edge of record.edges) {
      edgeInsert.run(
        this.materializedId('imedge', memory.id, edge.source, edge.target, edge.relation),
        memory.id,
        edge.source,
        edge.target,
        edge.relation,
        edge.weight,
        stringify(edge),
        memory.createdAt || at,
        at,
      );
    }
  }

  private loadMaterializedMemoryRecord(memory: AgentMemory): HybridMemoryRecord | null {
    const doc = this.db.prepare('SELECT * FROM intel_memory_documents WHERE memory_id = ?').get(memory.id) as any;
    if (!doc) return null;
    const nodes = this.db.prepare('SELECT payload_json FROM intel_memory_nodes WHERE memory_id = ? ORDER BY weight DESC, label ASC').all(memory.id)
      .map((row: any) => parseJson<MemoryGraphNode>(row.payload_json, null as unknown as MemoryGraphNode))
      .filter(Boolean);
    const edges = this.db.prepare('SELECT payload_json FROM intel_memory_edges WHERE memory_id = ? ORDER BY weight DESC, relation ASC').all(memory.id)
      .map((row: any) => parseJson<MemoryGraphEdge>(row.payload_json, null as unknown as MemoryGraphEdge))
      .filter(Boolean);
    return {
      memory,
      embedding: {
        method: doc.embedding_method || 'lexical_hash_fallback',
        dimensions: Number(doc.embedding_dimensions || 96),
        values: parseJson<number[]>(doc.embedding_json, []),
      },
      nodes,
      edges,
      tokens: parseJson<string[]>(doc.tokens_json, []),
      contentHash: String(doc.content_hash || ''),
    } as HybridMemoryRecord;
  }

  private listMaterializedMemoryRecords(filters: { projectId?: string; includeArchived?: boolean; limit?: number } = {}) {
    return this.listAgentMemories({
      projectId: filters.projectId,
      includeArchived: filters.includeArchived,
      limit: filters.limit || 1_000,
    }).map((memory) => this.loadMaterializedMemoryRecord(memory) || buildHybridMemoryRecord(memory));
  }

  private recordMemoryRetrieval(input: {
    query: string;
    ranking: ReturnType<typeof rankHybridMemoryRecords>;
  }) {
    const at = nowIso();
    this.db.prepare(`
      INSERT INTO intel_memory_retrieval_events
      (id, query_hash, query_preview, selected_memory_ids_json, ranking_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      id('imret'),
      sha256(input.query),
      String(input.query || '').slice(0, 500),
      stringify(input.ranking.map((entry) => entry.memory.id)),
      stringify(input.ranking.map((entry) => ({
        memoryId: entry.memory.id,
        score: entry.score,
        vectorScore: entry.vectorScore,
        lexicalScore: entry.lexicalScore,
        graphScore: entry.graphScore,
        operationalScore: entry.operationalScore,
        matchedNodes: entry.matchedNodes,
      }))),
      at,
    );
  }

  private worldSourceFromRow(row: any): WorldMemorySource {
    return {
      id: row.id,
      title: row.title,
      sourceApp: row.source_app,
      sourceKind: row.source_kind,
      scopeKey: row.scope_key,
      projectId: row.project_id || null,
      datasetId: row.dataset_id || null,
      sensitivity: row.sensitivity,
      encryptionState: row.encryption_state,
      contentHash: row.content_hash,
      byteSize: Number(row.byte_size || 0),
      chunkCount: Number(row.chunk_count || 0),
      nodeCount: Number(row.node_count || 0),
      edgeCount: Number(row.edge_count || 0),
      tags: parseJson<string[]>(row.tags_json, []),
      labels: parseJson<string[]>(row.labels_json, []),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      originClass: row.origin_class || 'legacy',
      projectionPolicy: row.projection_policy || 'legacy_compat',
      quarantineStatus: row.quarantine_status || 'clear',
      quarantineReason: row.quarantine_reason || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at || null,
      deletedReason: row.deleted_reason || null,
    };
  }

  private worldDatasetFromRow(row: any): WorldMemoryDataset {
    return {
      id: row.id,
      name: row.name,
      description: row.description || null,
      projectId: row.project_id || null,
      sensitivity: row.sensitivity || 'internal',
      tags: parseJson<string[]>(row.tags_json, []),
      labels: parseJson<string[]>(row.labels_json, []),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      sourceCount: Number(row.source_count || 0),
      byteSize: Number(row.byte_size || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at || null,
      deletedReason: row.deleted_reason || null,
    };
  }

  private worldChunkFromRow(row: any, includeText = false): WorldMemoryChunk {
    return {
      id: row.id,
      sourceId: row.source_id,
      chunkIndex: Number(row.chunk_index || 0),
      title: row.title || null,
      // F-085: encrypted rows keep no plaintext preview; it is derived from the text.
      preview: row.preview || (row.content_ciphertext ? summarizeWorldMemoryText(readWorldMemoryChunkText(this.worldMemoryKey, row) || '') : ''),
      text: includeText ? this.decryptWorldMemoryText(row) : undefined,
      contentHash: row.content_hash,
      tokenCount: Number(row.token_count || 0),
      embeddingMethod: row.embedding_method,
      embeddingDimensions: row.embedding_dimensions == null ? WORLD_MEMORY_EMBEDDING_DIMENSIONS : Number(row.embedding_dimensions),
      vectorRowid: row.vector_rowid == null ? null : Number(row.vector_rowid),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      createdAt: row.created_at,
    };
  }

  private worldNodeFromRow(row: any): WorldMemoryNode {
    return {
      id: row.id,
      sourceId: row.source_id,
      nodeKey: row.node_key,
      label: row.label,
      kind: row.kind,
      weight: Number(row.weight || 0),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    };
  }

  private repairedWorldNodeLabel(node: WorldMemoryNode, maxLength: number) {
    const wholeHeadline = node.kind !== 'chunk';
    const sanitized = sanitizeWorldMemoryLabel(node.label, maxLength, {allowAttributedQuote:node.kind==='evidence',wholeHeadline});
    const looksGeneric = /^(?:blackboard\s*[·•/-]\s*)?(?:flash[-\s]?wire\s*[·•/-]\s*)?(?:event|memory packet|app memory packet|snapshot|record|untitled|unknown|data packet)$/i
      .test(normalizeWorldMemoryText(sanitized || node.label).replace(/\s+/g, ' ').trim());
    if (sanitized && !looksGeneric) return sanitized;

    const sourceRow = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(node.sourceId) as any;
    if (sourceRow) {
      const source = this.worldSourceFromRow(sourceRow);
      const derived = deriveReadableWorldMemoryTitle({
        title: source.title,
        sourceApp: source.sourceApp,
        sourceKind: source.sourceKind,
        metadata: {
          ...(source.metadata || {}),
          ...(node.metadata || {}),
        },
      }, normalizeWorldMemoryText(source.metadata || {}));
      const repaired = sanitizeWorldMemoryLabel(derived, maxLength, { wholeHeadline });
      if (repaired && !/^(?:blackboard\s*[·•/-]\s*)?(?:flash[-\s]?wire\s*[·•/-]\s*)?(?:event|memory packet|app memory packet|snapshot|record|untitled|unknown|data packet)$/i.test(repaired)) {
        return repaired;
      }
    }

    return sanitized;
  }

  private worldNodeForGraphProjection(node: WorldMemoryNode): WorldMemoryNode {
    const maxLength = node.kind === 'source' ? 110 : node.kind === 'chunk' ? 54 : 80;
    const label = this.repairedWorldNodeLabel(node, maxLength)
      || `${node.kind.replace(/_/g, ' ')} · ${String(node.nodeKey || node.id).split(':').pop()?.slice(0, 10) || 'record'}`;
    return {
      ...node,
      label,
      metadata: {
        ...(node.metadata || {}),
        rawLabel: node.label === label ? undefined : node.label,
        displayLabel: label,
        labelSanitized: node.label !== label,
      },
    };
  }

  private worldEdgeFromRow(row: any): WorldMemoryEdge {
    return {
      id: row.id,
      sourceId: row.source_id,
      sourceNodeKey: row.source_node_key,
      targetNodeKey: row.target_node_key,
      relation: row.relation,
      weight: Number(row.weight || 0),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    };
  }

  private worldObjectFromRow(row: any): WorldMemoryObject {
    return {
      id: row.id,
      canonicalKey: row.canonical_key,
      kind: row.kind,
      subtype: row.subtype || '',
      displayLabel: row.display_label,
      normalizedLabel: row.normalized_label,
      description: row.description || '',
      aliases: parseJson<string[]>(row.aliases_json, []),
      identifiers: parseJson<Record<string, string>>(row.identifiers_json, {}),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      epistemicClass: row.epistemic_class || 'legacy_candidate',
      quarantineStatus: row.quarantine_status || 'clear',
      projectId: row.project_id || null,
      datasetId: row.dataset_id || null,
      sensitivity: row.sensitivity || 'internal',
      confidence: Number(row.confidence ?? 0.5),
      computedConfidence: row.computed_confidence == null ? null : Number(row.computed_confidence),
      confidenceScorecard: this.storedConfidenceScorecard(row.confidence_scorecard_json)?.scorecard || null,
      confidenceMode: row.confidence_mode === 'active' ? 'active' : 'shadow',
      calibratedProbability: false,
      reviewStatus: row.review_status || 'unreviewed',
      sourceCount: Number(row.source_count || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at || null,
      deletedReason: row.deleted_reason || null,
      revision: Number(row.revision || 1),
    };
  }

  private worldRelationFromRow(row: any): WorldMemoryRelation {
    return {
      id: row.id,
      relationKey: row.relation_key,
      sourceObjectId: row.source_object_id,
      targetObjectId: row.target_object_id,
      relationType: row.relation_type,
      direction: row.direction === 'symmetric' ? 'symmetric' : 'directed',
      label: row.label,
      description: row.description || '',
      confidence: Number(row.confidence ?? 0.5),
      computedConfidence: row.computed_confidence == null ? null : Number(row.computed_confidence),
      confidenceScorecard: this.storedConfidenceScorecard(row.confidence_scorecard_json)?.scorecard || null,
      confidenceMode: row.confidence_mode === 'active' ? 'active' : 'shadow',
      calibratedProbability: false,
      status: row.status || 'draft',
      evidence: parseJson<Array<Record<string, unknown>>>(row.evidence_json, []),
      originSourceId: row.origin_source_id || null,
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      epistemicStatus: row.epistemic_status || 'provisional',
      validationStatus: row.validation_status || 'legacy_unvalidated',
      quarantineStatus: row.quarantine_status || 'clear',
      ...(row.hierarchy_scheme ? { hierarchy: { scheme: String(row.hierarchy_scheme), validFrom: row.valid_from || null, validTo: row.valid_to || null } } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at || null,
      deletedReason: row.deleted_reason || null,
      revision: Number(row.revision || 1),
    };
  }

  private worldAnalysisFromRow(row: any): WorldMemoryAnalysisArtifact {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      scope: row.scope,
      view: row.view,
      objective: row.objective || '',
      graphRevision: Number(row.graph_revision || 0),
      graphFingerprint: row.graph_fingerprint,
      provider: row.provider || '',
      model: row.model || '',
      status: row.status,
      summaryMarkdown: row.summary_markdown || '',
      visibleReasoningSummary: row.visible_reasoning_summary || '',
      structuredReport: row.structured_report_json ? parseJson<NeuralAnalysisReportV2 | null>(row.structured_report_json, null) : null,
      metrics: parseJson<Record<string, unknown>>(row.metrics_json, {}),
      error: row.error_json ? parseJson<Record<string, unknown>>(row.error_json, {}) : null,
      supersedesId: row.supersedes_id || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at || null,
      staleAt: row.stale_at || null,
    };
  }

  /** A stamp for one outstanding worker read only. A withdrawal can change
   * a source, lifecycle or original without updating a graph row. */
  graphReadStamp() {
    return String(this.db.pragma('data_version', { simple: true })) + ':' +
      (this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  }

  getWorldMemoryGraphRevision() {
    const cached = this.db.prepare('SELECT value FROM intel_world_memory_graph_revision_cache WHERE id = 1').get() as { value?: number } | undefined;
    if (cached) {
      const value = Number(cached.value);
      if (!Number.isSafeInteger(value) || value < 0) {
        throw Object.assign(new Error('Unified Memory graph revision cache is invalid.'), {
          statusCode: 500,
          detail: { code: 'WORLD_MEMORY_INVALID_GRAPH_REVISION' },
        });
      }
      return value;
    }
    // Fresh databases always receive the cache through migrations. This
    // fallback is intentionally an opaque epoch seed, not the pre-v38 sum of
    // live row revisions; ordering and arithmetic are not part of the API.
    const value = 1;
    this.db.prepare('INSERT INTO intel_world_memory_graph_revision_cache(id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value').run(value);
    return value;
  }

  withWorldMemoryReadSnapshot<T>(read: () => T): T {
    return this.db.transaction(read)();
  }

  listWorldMemoryObjects(input: WorldMemoryCatalogInput = {}) {
    return readWorldMemoryCatalog({db:this.db,
      getGraphRevision:()=>this.getWorldMemoryGraphRevision(),
      objectFromRow:row=>this.worldObjectFromRow(row),
      relationFromRow:row=>this.worldRelationFromRow(row),
    },input);
  }

  /** The one canonical record of a feed article, found by its article ID or its web address (unique indexes), with
   * merges followed. Null when the article was never admitted. Used to link research that cited a feed search result
   * to the article itself rather than to a copy (17 Dec 2026). */
  findCanonicalNewsArticleRecordId(input: { articleId?: string | null; url?: string | null }): string | null {
    const url = input.url ? normalizeCanonicalNewsUrl(input.url) : null;
    const article = (input.articleId ? this.db.prepare('SELECT id FROM intel_news_articles WHERE id = ?').get(input.articleId) : undefined) as { id?: string } | undefined
      || (url ? this.db.prepare('SELECT id FROM intel_news_articles WHERE normalized_url = ? LIMIT 1').get(url) : undefined) as { id?: string } | undefined;
    if (!article?.id) return null;
    const resolved = this.resolveWorldMemoryObjectIdentity({ canonicalKey: canonicalNewsArticleObjectKey(article.id) })?.row;
    return resolved && !resolved.deleted_at ? String(resolved.id) : null;
  }

  getWorldMemoryObject(objectId: string, includeDeleted = false) {
    return readWorldMemoryObject({db:this.db,objectFromRow:row=>this.worldObjectFromRow(row)},objectId,includeDeleted);
  }

  /** The live record without the number of its sources. Counting them takes three index reads for each source (0.2 s cold
   * for a person in 850 articles), and admission, which only asks what the record is, did it several times per article. */
  getWorldMemoryObjectIdentity(objectId: string): Omit<WorldMemoryObject, 'sourceCount'> | null {
    const row = resolveReadWorldMemoryObjectIdentity({ db: this.db }, { objectId })?.row;
    if (!row || row.deleted_at) return null;
    if((row.subtype==='alert'||String(row.canonical_key||'').startsWith('source-record:wm_app_data_alerts_')) &&
      !this.db.prepare(`SELECT 1 FROM intel_world_memory_objects o WHERE o.id=? AND ${linkedSituationAlertCurrentSql('o','object')}`).get(row.id)) return null;
    const { sourceCount: _notCounted, ...record } = this.worldObjectFromRow(row);
    return record;
  }

  listWorldMemoryObjectsByIds(objectIds: string[], includeDeleted = false) {
    return readWorldMemoryObjectsByIds({db:this.db,objectFromRow:row=>this.worldObjectFromRow(row)},objectIds,includeDeleted);
  }

  readWorldMemoryEntityEvidence(objectIds: readonly string[]) {
    return this.withWorldMemoryReadSnapshot(() => readEntityEvidence({ db: this.db, getGraphRevision: () => this.getWorldMemoryGraphRevision() }, objectIds));
  }

  listWorldMemoryRelations(input: WorldMemoryRelationReadInput = {}) {
    return readWorldMemoryRelations({db:this.db,getGraphRevision:()=>this.getWorldMemoryGraphRevision(),relationFromRow:row=>this.worldRelationFromRow(row)},input);
  }

  private worldMemoryConfidenceMode(): WorldMemoryConfidenceMode {
    return String(process.env.GODS_EYE_WORLD_MEMORY_CONFIDENCE_MODE || '').toLowerCase() === 'active'
      ? 'active'
      : 'shadow';
  }

  private worldMemoryConfidenceContributionFromRow(row: any): WorldMemoryConfidenceContribution {
    return {
      id: String(row.id),
      targetType: String(row.target_type) as WorldMemoryConfidenceTargetType,
      targetId: String(row.target_id),
      sourceId: row.source_id || null,
      dependencyGroupId: String(row.dependency_group_id),
      dependencyGroupKey: String(row.dependency_group_key || row.group_key || row.dependency_group_id),
      dependencyGroupType: String(row.dependency_group_type || row.group_type || 'unknown'),
      contributionType: String(row.contribution_type) as WorldMemoryConfidenceContribution['contributionType'],
      direction: Number(row.direction) < 0 ? -1 : 1,
      weight: Number(row.weight ?? 1),
      extractionScore: Number(row.extraction_score ?? 0.5),
      identityResolutionScore: Number(row.identity_resolution_score ?? 0.5),
      relationshipSupportScore: Number(row.relationship_support_score ?? 0.5),
      sourceReliabilityScore: Number(row.source_reliability_score ?? 0.5),
      evidenceHash: String(row.evidence_hash || ''),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      isActive: Number(row.is_active ?? 1) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private resolveWorldMemoryDependencyGroup(input: WorldMemoryConfidenceContributionInput) {
    let groupKey = String(input.dependencyGroupKey || '').trim().slice(0, 500);
    let groupType = String(input.dependencyGroupType || '').trim().slice(0, 120);
    let sourceMetadata: Record<string, unknown> = {};
    if (input.sourceId) {
      const source = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(input.sourceId) as any;
      if (!source) throw Object.assign(new Error('Confidence contribution source was not found.'), { statusCode: 409 });
      sourceMetadata = parseJson<Record<string, unknown>>(source.metadata_json, {});
      if (!groupKey) {
        const explicit = sourceMetadata.dependencyGroupKey
          || sourceMetadata.canonicalArticleId
          || sourceMetadata.articleRevisionId
          || sourceMetadata.contentFingerprint
          || sourceMetadata.coverageClusterId;
        groupKey = explicit
          ? `source-dependency:${String(explicit)}`
          // Stable source identity is the safe fallback. A matching body hash
          // does not prove that two separately identified publishers or
          // observations are dependent; explicit canonical/content metadata
          // above is required before their support is collapsed.
          : `source:${String(source.id)}`;
      }
      if (!groupType) {
        groupType = sourceMetadata.canonicalArticleId
          ? 'canonical_article'
          : sourceMetadata.coverageClusterId
            ? 'coverage_cluster'
            : 'content_hash';
      }
    }
    if (!groupKey) groupKey = `manual:${input.targetType}:${input.targetId}:${input.contributionType}`;
    if (!groupType) groupType = input.sourceId ? 'source' : 'manual';
    const groupId = `wmdep_${sha256(groupKey).slice(0, 24)}`;
    const at = nowIso();
    this.db.prepare(`
      INSERT INTO intel_world_memory_source_dependency_groups
        (id, group_key, group_type, metadata_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(group_key) DO UPDATE SET
        group_type = excluded.group_type,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at
      WHERE group_type IS NOT excluded.group_type OR metadata_json IS NOT excluded.metadata_json
    `).run(groupId, groupKey, groupType, stringify(groupKey.startsWith('source-dependency:stock-workspace:')
       ? {basis:'versioned_workspace',sourceApp:'stock-desk'} : { ...sourceMetadata, ...(input.metadata || {}) }), at, at);
    return { groupId, groupKey, groupType };
  }

  private writeWorldMemoryConfidenceContribution(
    input: WorldMemoryConfidenceContributionInput,
    options: { recalculate?: boolean; onRecord?: boolean } = {},
  ) {
    const table = input.targetType === 'object'
      ? 'intel_world_memory_objects'
      : input.targetType === 'relation'
        ? 'intel_world_memory_relations'
        : '';
    if (!table) throw Object.assign(new Error('Confidence contribution target type is invalid.'), { statusCode: 400 });
    if (!WORLD_MEMORY_CONFIDENCE_CONTRIBUTION_TYPES.includes(input.contributionType as any)) {
      throw Object.assign(new Error('Confidence contribution type is invalid.'), { statusCode: 400 });
    }
    if (input.direction != null && input.direction !== 1 && input.direction !== -1) {
      throw Object.assign(new Error('Confidence contribution direction must be 1 or -1.'), { statusCode: 400 });
    }
    const bounded = (value: unknown, fallback: number, maximum = 1) => {
      const numeric = Number(value);
      return Number.isFinite(numeric) ? Math.max(0, Math.min(maximum, numeric)) : fallback;
    };
    const target = this.db.prepare(`SELECT id FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(input.targetId);
    if (!target) throw Object.assign(new Error('Confidence contribution target was not found.'), { statusCode: 404 });
    if (options.onRecord !== false && this.keepStartingConfidenceOnRecord(input)) {
      const contribution = startingContribution(input.targetType, this.startingConfidenceRow(input.targetType, input.targetId)) as WorldMemoryConfidenceContribution;
      return { contribution, scorecard: options.recalculate === false ? null : this.recalculateWorldMemoryConfidence(input.targetType, input.targetId) };
    }
    const dependency = this.resolveWorldMemoryDependencyGroup(input);
    const evidenceHash = String(input.evidenceHash || sha256({
      targetType: input.targetType,
      targetId: input.targetId,
      sourceId: input.sourceId || null,
      contributionType: input.contributionType,
      metadata: input.metadata || {},
    }));
    const contributionKey = `${input.targetType}:${input.targetId}:${dependency.groupId}:${input.contributionType}:${evidenceHash}`;
    const contributionId = input.id || `wmconf_${sha256(contributionKey).slice(0, 24)}`;
    const at = nowIso();
    // Only this group's part of the scorecard's sums changes; its rows (one or a few) are read before and after.
    const group = () => this.confidenceEvidence(input.targetType, input.targetId, dependency.groupId);
    const before = options.recalculate !== false && input.contributionType !== STARTING_CONFIDENCE_TYPE ? group() : undefined;
    this.db.prepare(`
      INSERT INTO intel_world_memory_confidence_contributions
        (id, target_type, target_id, source_id, dependency_group_id, contribution_type, direction, weight,
         extraction_score, identity_resolution_score, relationship_support_score, source_reliability_score,
         evidence_hash, metadata_json, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(target_type, target_id, dependency_group_id, contribution_type, evidence_hash) DO UPDATE SET
        source_id = excluded.source_id,
        direction = excluded.direction,
        weight = excluded.weight,
        extraction_score = excluded.extraction_score,
        identity_resolution_score = excluded.identity_resolution_score,
        relationship_support_score = excluded.relationship_support_score,
        source_reliability_score = excluded.source_reliability_score,
        metadata_json = excluded.metadata_json,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
      WHERE source_id IS NOT excluded.source_id OR direction IS NOT excluded.direction OR weight IS NOT excluded.weight
        OR extraction_score IS NOT excluded.extraction_score OR identity_resolution_score IS NOT excluded.identity_resolution_score
        OR relationship_support_score IS NOT excluded.relationship_support_score OR source_reliability_score IS NOT excluded.source_reliability_score
        OR metadata_json IS NOT excluded.metadata_json OR is_active IS NOT excluded.is_active
    `).run(
      contributionId,
      input.targetType,
      input.targetId,
      input.sourceId || null,
      dependency.groupId,
      input.contributionType,
      input.direction === -1 ? -1 : 1,
      bounded(input.weight, 1, 2),
      bounded(input.extractionScore, 0.5),
      bounded(input.identityResolutionScore, 0.5),
      bounded(input.relationshipSupportScore, 0.5),
      bounded(input.sourceReliabilityScore, 0.5),
      evidenceHash,
      stringify(input.metadata || {}),
      input.isActive === false ? 0 : 1,
      at,
      at,
    );
    const row = this.db.prepare(`
      SELECT contribution.*,
        dependency.group_key AS dependency_group_key,
        dependency.group_type AS dependency_group_type
      FROM intel_world_memory_confidence_contributions contribution
      JOIN intel_world_memory_source_dependency_groups dependency
        ON dependency.id = contribution.dependency_group_id
      WHERE contribution.target_type = ?
        AND contribution.target_id = ?
        AND contribution.dependency_group_id = ?
        AND contribution.contribution_type = ?
        AND contribution.evidence_hash = ?
    `).get(
      input.targetType,
      input.targetId,
      dependency.groupId,
      input.contributionType,
      evidenceHash,
    ) as any;
    const contribution = this.worldMemoryConfidenceContributionFromRow(row);
    const scorecard = options.recalculate === false
      ? null
      : this.recalculateWorldMemoryConfidence(input.targetType, input.targetId, before && { before, after: group() });
    return { contribution, scorecard };
  }

  private startingConfidenceRow(targetType: WorldMemoryConfidenceTargetType, targetId: string) {
    return this.db.prepare(targetType === 'object'
      ? 'SELECT id, starting_confidence, starting_direction, created_at, updated_at FROM intel_world_memory_objects WHERE id = ?'
      : 'SELECT id, starting_confidence, starting_direction, relation_key, relation_type, created_at, updated_at FROM intel_world_memory_relations WHERE id = ?',
    ).get(targetId) as StartingConfidenceRow | undefined;
  }

  /** Writes a plain starting confidence to the record's own columns. False when it belongs in the ledger: it is not plain,
   * or the record was written before the columns and its ledger row is the one to update. */
  private keepStartingConfidenceOnRecord(input: WorldMemoryConfidenceContributionInput) {
    const row = input.contributionType === STARTING_CONFIDENCE_TYPE ? this.startingConfidenceRow(input.targetType, input.targetId) : undefined;
    if (!row || !isPlainStartingConfidence(input, row)) return false;
    if (row.starting_confidence == null && this.db.prepare(`SELECT 1 FROM intel_world_memory_confidence_contributions
      WHERE target_type = ? AND target_id = ? AND contribution_type = '${STARTING_CONFIDENCE_TYPE}' LIMIT 1`).get(input.targetType, input.targetId)) return false;
    this.db.prepare(`UPDATE ${input.targetType === 'object' ? 'intel_world_memory_objects' : 'intel_world_memory_relations'}
      SET starting_confidence = ?, starting_direction = ? WHERE id = ?`).run(Number(input.sourceReliabilityScore), input.direction === -1 ? -1 : 1, input.targetId);
    return true;
  }

  /** Moves a record's starting confidence into the ledger, before a change that edits the ledger itself. */
  private keepStartingConfidenceInLedger(targetType: WorldMemoryConfidenceTargetType, targetId: string) {
    const starting = startingContribution(targetType, this.startingConfidenceRow(targetType, targetId));
    if (!starting) return null;
    const { id: _id, dependencyGroupId: _group, dependencyGroupKey, dependencyGroupType, createdAt: _created, updatedAt: _updated, ...input } = starting;
    const { contribution } = this.writeWorldMemoryConfidenceContribution({ ...input, dependencyGroupKey, dependencyGroupType }, { recalculate: false, onRecord: false });
    this.db.prepare(`UPDATE ${targetType === 'object' ? 'intel_world_memory_objects' : 'intel_world_memory_relations'}
      SET starting_confidence = NULL, starting_direction = NULL WHERE id = ?`).run(targetId);
    return contribution;
  }

  upsertWorldMemoryConfidenceContribution(input: WorldMemoryConfidenceContributionInput) {
    return this.writeWorldMemoryConfidenceContribution(input);
  }

  listWorldMemoryConfidenceContributions(
    targetType: WorldMemoryConfidenceTargetType,
    targetId: string,
  ): WorldMemoryConfidenceContribution[] {
    const starting = startingContribution(targetType, this.startingConfidenceRow(targetType, targetId));
    const ledger = (this.db.prepare(`
      SELECT contribution.*,
        dependency.group_key AS dependency_group_key,
        dependency.group_type AS dependency_group_type
      FROM intel_world_memory_confidence_contributions contribution
      JOIN intel_world_memory_source_dependency_groups dependency
        ON dependency.id = contribution.dependency_group_id
      WHERE contribution.target_type = ? AND contribution.target_id = ?
      ORDER BY contribution.is_active DESC, contribution.updated_at DESC
    `).all(targetType, targetId) as any[])
      .map((row) => this.worldMemoryConfidenceContributionFromRow(row));
    // An earlier build that was opened in between wrote the same contribution to the ledger: one of the two is enough.
    if (!starting || ledger.some((entry) => entry.dependencyGroupId === starting.dependencyGroupId && entry.evidenceHash === starting.evidenceHash)) return ledger;
    // Active first: the starting confidence sits after the active evidence and before anything withdrawn.
    const withdrawn = ledger.findIndex((entry) => !entry.isActive);
    ledger.splice(withdrawn < 0 ? ledger.length : withdrawn, 0, starting);
    return ledger;
  }

  /** A stored scorecard, and the sums kept beside it with the number of ledger rows they stand for. Readers never see those. */
  private storedConfidenceScorecard(value: unknown): { scorecard: WorldMemoryConfidenceScorecard; totals: ConfidenceTotals | null; rows: number } | null {
    const stored = parseJson<(WorldMemoryConfidenceScorecard & { totals?: unknown; totalRows?: unknown }) | null>(coldJson(this.db).text(value), null);
    if (!stored) return null;
    const { totals, totalRows, ...scorecard } = stored;
    return { scorecard, totals: readConfidenceTotals(totals), rows: Number(totalRows) || 0 };
  }

  /** A record's ledger rows, or those of one of its groups, without the texts that the scorecard does not use. */
  private confidenceEvidence(targetType: WorldMemoryConfidenceTargetType, targetId: string, groupId?: string) {
    return this.db.prepare(`
      SELECT id, dependency_group_id AS dependencyGroupId, direction, weight, extraction_score AS extractionScore, identity_resolution_score AS identityResolutionScore,
        relationship_support_score AS relationshipSupportScore, source_reliability_score AS sourceReliabilityScore, evidence_hash AS evidenceHash, is_active AS isActive
      FROM intel_world_memory_confidence_contributions WHERE target_type = ? AND target_id = ? ${groupId ? 'AND dependency_group_id = ? ' : ''}ORDER BY is_active DESC, updated_at DESC
    `).all(targetType, targetId, ...(groupId ? [groupId] : [])) as Array<ConfidenceEvidence & { evidenceHash: string; isActive: number }>;
  }

  /** The sums of all active evidence. With `changed`, the rows of one group before and after a write, the kept sums and
   * those rows are enough. Read whole, a record with 850 sources took 0.85 s from a cold disk for each further article
   * that named it (21 Dec 2026). Every other change of the ledger reads it whole or drops the sums (dropConfidenceTotals);
   * on a source change or a multiple of sixteen stored rows, check the ledger's row count too. */
  private worldMemoryConfidenceTotals(targetType: WorldMemoryConfidenceTargetType, targetId: string, scorecard: unknown, changed?: GroupChange): { totals: ConfidenceTotals; rows: number; any: boolean } {
    const kept = changed ? this.storedConfidenceScorecard(scorecard) : null;
    if (changed && kept?.totals) {
      const rows = kept.rows + changed.after.length - changed.before.length;
      if ((!changed.checkRowCount && kept.rows % 16) || rows === Number(this.db.prepare('SELECT COUNT(*) FROM intel_world_memory_confidence_contributions WHERE target_type = ? AND target_id = ?').pluck().get(targetType, targetId)))
        return { totals: changeConfidenceGroup(kept.totals, changed.before.filter((entry) => entry.isActive), changed.after.filter((entry) => entry.isActive)), rows, any: true };
    }
    const starting = startingContribution(targetType, this.startingConfidenceRow(targetType, targetId));
    const ledger = this.confidenceEvidence(targetType, targetId);
    const active: ConfidenceEvidence[] = ledger.filter((entry) => entry.isActive);
    // As in the list of contributions: an earlier build may have written the starting confidence to the ledger as well.
    if (starting && !ledger.some((entry) => entry.dependencyGroupId === starting.dependencyGroupId && entry.evidenceHash === starting.evidenceHash)) active.push(starting);
    return { totals: confidenceTotals(active), rows: ledger.length, any: Boolean(starting) || ledger.length > 0 };
  }

  /** For a change of the ledger that does not write the scorecard again: the next one reads the ledger whole. */
  private dropConfidenceTotals(targetType: WorldMemoryConfidenceTargetType, targetId: string) {
    const table = targetType === 'object' ? 'intel_world_memory_objects' : 'intel_world_memory_relations';
    const kept = this.storedConfidenceScorecard(this.db.prepare(`SELECT confidence_scorecard_json FROM ${table} WHERE id = ?`).pluck().get(targetId));
    if (kept?.totals) this.db.prepare(`UPDATE ${table} SET confidence_scorecard_json = ? WHERE id = ?`).run(coldJson(this.db).pack('scorecard', stringify(kept.scorecard)), targetId);
  }

  private recalculateWorldMemoryConfidence(
    targetType: WorldMemoryConfidenceTargetType,
    targetId: string,
    changed?: Parameters<IntelRuntimeStore['worldMemoryConfidenceTotals']>[3],
  ) {
    const table = targetType === 'object'
      ? 'intel_world_memory_objects'
      : 'intel_world_memory_relations';
    const current = this.db.prepare(`SELECT confidence, confidence_scorecard_json FROM ${table} WHERE id = ?`).get(targetId) as any;
    if (!current) throw Object.assign(new Error('Confidence scorecard target was not found.'), { statusCode: 404 });
    const { totals, rows, any } = this.worldMemoryConfidenceTotals(targetType, targetId, current.confidence_scorecard_json, changed);
    const scorecard = confidenceScorecard({
      targetType,
      targetId,
      totals,
      fallbackConfidence: any ? 0.5 : Number(current.confidence ?? 0.5),
      computedAt: nowIso(),
    });
    // The sums are kept from the eighth contribution on: below that a full read is a page or two.
    const kept = totals.contributions >= KEEP_CONFIDENCE_TOTALS_AT ? { ...scorecard, totals: packConfidenceTotals(totals), totalRows: rows } : scorecard;
    const mode = this.worldMemoryConfidenceMode();
    const at = nowIso();
    this.db.prepare(`
      UPDATE ${table}
      SET computed_confidence = ?,
          confidence_scorecard_json = ?,
          confidence_calibrated = 0,
          confidence_mode = ?,
          confidence = CASE WHEN ? = 'active' THEN ? ELSE confidence END,
          updated_at = CASE WHEN ? = 'active' THEN ? ELSE updated_at END,
          revision = revision + CASE WHEN ? = 'active' THEN 1 ELSE 0 END
      WHERE id = ?
    `).run(
      scorecard.finalConfidence,
      coldJson(this.db).pack('scorecard', stringify(kept)),
      mode,
      mode,
      scorecard.finalConfidence,
      mode,
      at,
      mode,
      targetId,
    );
    return scorecard;
  }

  getWorldMemoryConfidenceScorecard(
    targetType: WorldMemoryConfidenceTargetType,
    targetId: string,
  ) {
    const table = targetType === 'object'
      ? 'intel_world_memory_objects'
      : targetType === 'relation'
        ? 'intel_world_memory_relations'
        : '';
    if (!table) throw Object.assign(new Error('Confidence scorecard target type is invalid.'), { statusCode: 400 });
    const row = this.db.prepare(`
      SELECT confidence, computed_confidence, confidence_scorecard_json, confidence_mode
      FROM ${table}
      WHERE id = ? AND deleted_at IS NULL
    `).get(targetId) as any;
    if (!row) throw Object.assign(new Error('Confidence scorecard target was not found.'), { statusCode: 404 });
    const stored = this.storedConfidenceScorecard(row.confidence_scorecard_json)?.scorecard;
    return {
      scorecard: stored || aggregateWorldMemoryConfidence({
        targetType,
        targetId,
        contributions: [],
        fallbackConfidence: Number(row.confidence ?? 0.5),
      }),
      contributions: this.listWorldMemoryConfidenceContributions(targetType, targetId),
      mode: row.confidence_mode === 'active' ? 'active' as const : 'shadow' as const,
      legacyConfidence: Number(row.confidence ?? 0.5),
      computedConfidence: row.computed_confidence == null ? null : Number(row.computed_confidence),
    };
  }

  deleteWorldMemoryConfidenceContribution(requestedId: string) {
    const starting = startingContributionTarget(requestedId);
    const contributionId = starting ? this.keepStartingConfidenceInLedger(starting.type, starting.id)?.id || requestedId : requestedId;
    const row = this.db.prepare(`
      SELECT target_type, target_id
      FROM intel_world_memory_confidence_contributions
      WHERE id = ?
    `).get(contributionId) as any;
    if (!row) return false;
    this.db.prepare(`
      UPDATE intel_world_memory_confidence_contributions
      SET is_active = 0, updated_at = ?
      WHERE id = ?
    `).run(nowIso(), contributionId);
    this.recalculateWorldMemoryConfidence(
      String(row.target_type) as WorldMemoryConfidenceTargetType,
      String(row.target_id),
    );
    return true;
  }

  private trackSourceObjectChanges(sourceId: string) {
    return sourceObjectChanges(this.db, sourceId, KEEP_CONFIDENCE_TOTALS_AT,
      (id, group) => this.confidenceEvidence('object', id, group));
  }

  /** Only one active confidence row per target and workspace. All versions remain individually
   * addressable through their original membership receipts, including after a restore. */
  private reconcileMarketSupport(sourceId:string,objectIds:string[],workspace:unknown, restore:boolean) {
    if(typeof workspace!=='string'||!workspace.startsWith('stock-workspace:'))return;
    const group='wmdep_'+sha256('source-dependency:'+workspace).slice(0,24);
    const representative=this.db.prepare(`SELECT source_id FROM intel_world_memory_confidence_contributions
      WHERE target_type='object' AND target_id=? AND dependency_group_id=? AND contribution_type='source_support'
      AND evidence_hash='market-edition:v2' AND is_active=1`);
    for (const objectId of new Set(objectIds)) {
      const current=representative.get(objectId,group) as {source_id:string}|undefined;
      if(restore ? current : current?.source_id!==sourceId) continue;
      const alternate=restore ? sourceId : (this.db.prepare(`SELECT os.source_id FROM intel_world_memory_object_sources os
        CROSS JOIN intel_world_memory_sources s ON s.id=os.source_id
        WHERE os.object_id=? AND os.source_id<>? AND os.extraction_method='stock-workspace-project'
          AND os.role='promoted_from' AND s.deleted_at IS NULL AND s.quarantine_status='clear'
          AND json_extract(s.metadata_json,'$.dependencyGroupKey')=? LIMIT 1`)
        .get(objectId,sourceId,workspace) as {source_id:string}|undefined)?.source_id;
      if (!alternate || !this.db.prepare("SELECT 1 FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL").get(objectId)) continue;
      this.writeWorldMemoryConfidenceContribution({
        targetType:'object',targetId:objectId,sourceId:alternate,contributionType:'source_support',
        direction:1,weight:1,extractionScore:.75,identityResolutionScore:.8,relationshipSupportScore:.7,sourceReliabilityScore:.5,
        evidenceHash:'market-edition:v2',metadata:{role:'promoted_from',extractionMethod:'stock-workspace-project'},
      });
    }
  }

  private setWorldMemorySourceConfidenceContributionsActive(sourceId: string, active: boolean) {
    const change = this.trackSourceObjectChanges(sourceId);
    const targets = this.db.prepare(`
      SELECT DISTINCT target_type, target_id
      FROM intel_world_memory_confidence_contributions
      WHERE source_id = ?
    `).all(sourceId) as Array<{
      target_type: WorldMemoryConfidenceTargetType;
      target_id: string;
    }>;
    this.db.prepare(`
      UPDATE intel_world_memory_confidence_contributions
      SET is_active = CASE
        WHEN ? = 0 THEN 0
        WHEN target_type = 'relation' THEN EXISTS (
          SELECT 1 FROM intel_world_memory_relations r
          WHERE r.id = target_id AND r.status <> 'rejected'
            AND (r.deleted_at IS NULL OR r.deleted_reason IN ('source_deleted','source_hard_deleted','source_replaced'))
        )
        ELSE 1 END, updated_at = ?
      WHERE source_id = ?
    `).run(active ? 1 : 0, nowIso(), sourceId);
    for (const target of targets) {
      const table = target.target_type === 'object'
        ? 'intel_world_memory_objects'
        : 'intel_world_memory_relations';
      if (this.db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(target.target_id)) {
        this.recalculateWorldMemoryConfidence(target.target_type, target.target_id,
          target.target_type === 'object' ? change(target.target_id) : undefined);
      }
    }
  }

  private findWorldMemoryObjectRedirect(input: {
    objectId?: string | null;
    canonicalKey?: string | null;
  }) {
    return readWorldMemoryObjectRedirect({db:this.db},input);
  }

  /**
   * Resolve an object reference without changing the database. Reads must not
   * path-compress redirects: a catalog lookup remains a read, while merge and
   * ingest transactions can repair/validate the redirect chain atomically.
   */
  private resolveWorldMemoryObjectIdentity(input: {
    objectId?: string | null;
    canonicalKey?: string | null;
  }): WorldMemoryObjectIdentityResolution | null {
    return resolveReadWorldMemoryObjectIdentity({db:this.db},input);
  }

  inspectStockTrace(raw:unknown) { return inspectStockTrace(this.db,this,raw); }
  marketWorkspaceHead(key:string) { return marketHead(this.db,key); }
  marketSource(id:string) { return checkMarketSource(this.db,id,this.getWorldMemorySourceById(id)); }
  /** Replayed promotion receipts are historical. Recheck each binding against the actual live record. */
  confirmMarketMembers(sourceId:string, snapshot:string, instruments:Array<{symbol:string;objectId:string}>) {
    const ids=[snapshot,...instruments.map(item=>item.objectId)];
    const source=this.marketSource(sourceId);
    if (!source || ids.length>33 || new Set(ids).size!==ids.length || !Array.isArray(source.metadata.symbols)
      || stringify(source.metadata.symbols)!==stringify(instruments.map(item=>item.symbol)))return false;
    const query=this.db.prepare(`SELECT 1 FROM intel_world_memory_object_sources os
      JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND os.object_id=?
        AND os.role='promoted_from' AND os.extraction_method='stock-workspace-project'
        AND o.deleted_at IS NULL AND o.review_status!='rejected' AND o.quarantine_status='clear' LIMIT 1`);
    const membership=this.db.prepare(`SELECT 1 FROM intel_world_memory_relation_sources rs
      CROSS JOIN intel_world_memory_relations r ON r.id=rs.relation_id
      WHERE rs.source_id=? AND r.source_object_id=? AND r.target_object_id=? AND r.relation_type='mentions'
      AND r.deleted_at IS NULL AND r.status!='rejected' AND r.quarantine_status='clear' LIMIT 1`);
    return ids.every(id=>!!query.get(sourceId,id)) && instruments.every(item=>!!membership.get(sourceId,snapshot,item.objectId));
  }

  /** Exact admitted Analytics document, including imports from earlier releases. */
  readAnalyticsPreparedRecord(intakeId: string, sourceId: string) {
    const canonicalKey = 'analytics-source:' + intakeId;
    const identity = this.resolveWorldMemoryObjectIdentity({ canonicalKey });
    if (!identity || identity.redirected || identity.canonicalKey !== canonicalKey) return undefined;
    const object = this.getWorldMemoryObject(identity.objectId);
    if (!object || object.reviewStatus === 'rejected' || object.quarantineStatus !== 'clear'
      || object.metadata.analyticsSourceId !== intakeId) return undefined;
    const [parent] = this.parentRecordPolicies([object.id]);
    if (!parent?.live || !parent.sources.some(source => source.sourceId === sourceId)) return undefined;
    return {
      id: object.id, revision: object.revision, displayLabel: object.displayLabel,
      kind: object.kind, subtype: object.subtype,
      sources: parent.sources.map(source => ({ sourceId: source.sourceId, version: source.version })),
    };
  }

  private worldMemorySensitivityRank(value: unknown) {
    return ({ public: 0, internal: 1, sensitive: 2, restricted: 3 } as Record<string, number>)[String(value || '').toLowerCase()] ?? 1;
  }

  private stricterWorldMemorySensitivity(left: unknown, right: unknown) {
    const leftValue = String(left || 'internal').toLowerCase();
    const rightValue = String(right || 'internal').toLowerCase();
    return this.worldMemorySensitivityRank(leftValue) >= this.worldMemorySensitivityRank(rightValue) ? leftValue : rightValue;
  }

  private mergeWorldMemoryJsonRecords(left: unknown, right: unknown, maxEntries = 8) {
    const leftRecord = left && typeof left === 'object' && !Array.isArray(left) ? left as Record<string, unknown> : {};
    const rightRecord = right && typeof right === 'object' && !Array.isArray(right) ? right as Record<string, unknown> : {};
    const merged: Record<string, unknown> = { ...leftRecord, ...rightRecord };
    // Each entry is one record's own metadata. Re-embedding the earlier entries
    // grew the journal geometrically over repeated merges; they are kept below.
    const provenance = [leftRecord, rightRecord]
      .map(({ mergedProvenance: _nested, ...record }) => record)
      .filter((record) => Object.keys(record).length > 0)
      .map((record) => stringify(record));
    if (provenance.length > 1) {
      merged.mergedProvenance = Array.from(new Set([
        ...(Array.isArray(leftRecord.mergedProvenance) ? leftRecord.mergedProvenance.map(String) : []),
        ...(Array.isArray(rightRecord.mergedProvenance) ? rightRecord.mergedProvenance.map(String) : []),
        ...provenance,
      ])).slice(-maxEntries);
    }
    return merged;
  }

  upsertWorldMemoryObject(input: Partial<WorldMemoryObject> & Pick<WorldMemoryObject, 'kind' | 'displayLabel'>, source?: {
    sourceId?: string | null;
    localReference?: string | null;
    role?: string;
    extractionMethod?: string;
    provenance?: Record<string, unknown>;
  }, options?: WorldMemoryObjectUpsertOptions) {
    return this.db.transaction(() => this.upsertWorldMemoryObjectInTransaction(input,source,options))();
  }

  entityEditor() {
    return createEntityEditor(this, this.db, {
      seal: value => {
        const {contentCiphertext,contentIv,contentTag}=this.encryptWorldMemoryText(JSON.stringify(value));
        if (!contentCiphertext) throw Object.assign(Error('The local Memory key is unavailable. Changes have not been saved.'),{statusCode:503});
        return JSON.stringify({content_ciphertext:contentCiphertext,content_iv:contentIv,content_tag:contentTag});
      },
      read: value => JSON.parse(this.decryptWorldMemoryText(JSON.parse(value))),
    });
  }

  /** Several records in one transaction (a bulk registry import writes a few hundred per slice, not one commit each).
   * Each record follows the same rules as `upsertWorldMemoryObject`; one failure rolls the whole slice back. */
  upsertWorldMemoryObjects(inputs: Array<Partial<WorldMemoryObject> & Pick<WorldMemoryObject, 'kind' | 'displayLabel'>>, source?: { sourceId?: string | null; role?: string; extractionMethod?: string }) {
    return this.db.transaction(() => inputs.map(input => this.upsertWorldMemoryObjectInTransaction(input, source)))();
  }

  /** Live registry place records (GeoNames countries, divisions and towns) after a rowid, in rowid order, for a bounded
   * enrichment pass (World Map place imagery). Walks the table in rowid order from the cursor and stops at the limit:
   * the registry import wrote its places in one run of rowids, so the walk reads little else. Returns the few fields
   * the pass needs, never whole metadata. */
  readRegistryPlacesAfter(afterRowid: number, limit: number) {
    return this.db.prepare(`SELECT o.rowid AS rowid, o.id, o.canonical_key AS canonicalKey, o.kind, o.subtype, o.display_label AS displayLabel,
      json_extract(o.identifiers_json,'$.geonames') AS geonames, json_extract(o.identifiers_json,'$.wikidata') AS wikidata,
      json_extract(o.metadata_json,'$.wikidata.pass') AS checkedAt, json_extract(o.metadata_json,'$.lat') AS lat,
      json_extract(o.metadata_json,'$.location.lat') AS locationLat, json_extract(o.metadata_json,'$.population') AS population,
      json_extract(o.metadata_json,'$.featureCode') AS featureCode
      FROM intel_world_memory_objects o
      WHERE o.rowid>? AND o.kind='location' AND o.deleted_at IS NULL AND json_extract(o.metadata_json,'$.registry')='geonames' ORDER BY o.rowid LIMIT ?`)
      .all(Math.max(0, Math.floor(afterRowid)), Math.max(1, Math.min(2_000, Math.floor(limit)))) as Array<{ rowid: number; id: string; canonicalKey: string; kind: string; subtype: string;
        displayLabel: string; geonames: string | null; wikidata: string | null; checkedAt: string | null; lat: number | null; locationLat: number | null; population: number | null; featureCode: string | null }>;
  }

  /** The registry population of several place records, read in one query per 500 IDs (a place card orders a state's
   * towns largest first; reading each whole record took about 1.3 s cold for Texas's 450 children). */
  readPlacePopulations(objectIds: readonly string[]) {
    const out = new Map<string, number>();
    const ids = [...new Set(objectIds)].slice(0, 2_000);
    for (let index = 0; index < ids.length; index += 500) {
      const slice = ids.slice(index, index + 500);
      const rows = this.db.prepare(`SELECT id, json_extract(metadata_json,'$.population') AS population FROM intel_world_memory_objects INDEXED BY sqlite_autoindex_intel_world_memory_objects_1
        WHERE id IN (${slice.map(() => '?').join(',')}) AND deleted_at IS NULL`).all(...slice) as Array<{ id: string; population: number | null }>;
      for (const row of rows) if (typeof row.population === 'number') out.set(row.id, row.population);
    }
    return out;
  }

  /** Several versions of one registry dataset are one source (storage/datasetVersionSupport.ts): the versions, the records each
   * one names, and the fold of plain repeats for a slice of those records. */
  datasetVersionSources(datasetId: string) { return datasetVersionSources(this.db, datasetId); }
  datasetVersionTargets(input: { sourceId: string; target: DatasetVersionTarget; after: number; limit: number }) { return datasetVersionTargets(this.db, input); }
  foldDatasetVersions(input: { versions: readonly string[]; target: DatasetVersionTarget; ids: readonly string[] }) {
    return foldDatasetVersions(this.db, input, (target, id) => this.recalculateWorldMemoryConfidence(target, id));
  }

  /** One transaction around several store writes from a trusted server producer (for example a registry slice's
   * records and their hierarchy links). Inner store transactions become savepoints; a throw rolls everything back. */
  inWorldMemoryTransaction<T>(work: () => T): T {
    return this.db.transaction(work)();
  }

  private upsertWorldMemoryObjectInTransaction(input: Partial<WorldMemoryObject> & Pick<WorldMemoryObject, 'kind' | 'displayLabel'>, source?: {sourceId?:string|null;localReference?:string|null;role?:string;extractionMethod?:string;provenance?:Record<string,unknown>}, options?: WorldMemoryObjectUpsertOptions) {
    // An article, source or event title is kept whole when it is one long sentence; an entity name is not.
    const incomingLabel = sanitizeWorldMemoryLabel(input.displayLabel, 220, {allowAttributedQuote:input.kind==='evidence',wholeHeadline:['evidence','source','event'].includes(input.kind)});
    const label = incomingLabel;
    if (!label) throw Object.assign(new Error('A readable object label is required.'), { statusCode: 400 });
    const metadata = input.metadata || {};
    const identityAnchorsAdmissible=(!source?.sourceId && metadata.originClass!=='model_extraction')
      || ['source_explicit','operator_reviewed'].includes(String(source?.provenance?.identityAnchorBasis||''))
      || (source?.extractionMethod==='canonical-news-actor-project' && source.provenance?.identityAnchorBasis==='curated_context');
    const proposedIdentifiers = input.identifiers;
    if (input.kind === 'entity' && !identityAnchorsAdmissible && input.identifiers) {
      input = { ...input, identifiers: withoutIdentityAnchors(input.identifiers) };
    }
    let canonicalKey = input.canonicalKey || canonicalWorldMemoryObjectKey({
      kind: input.kind,
      label,
      upstreamId: typeof metadata.upstreamId === 'string' ? metadata.upstreamId : input.id || null,
      externalId: typeof metadata.externalId === 'string' ? metadata.externalId : null,
      coverageClusterId: typeof metadata.coverageClusterId === 'string' ? metadata.coverageClusterId : null,
      context: typeof metadata.jurisdiction === 'string' ? metadata.jurisdiction : input.subtype || null,
    });
    let resolvedIdentity = this.resolveWorldMemoryObjectIdentity({ objectId: input.id, canonicalKey });
    let identityBasis = 'canonical_reference';
    if(input.kind==='entity'){
      const priorIdentity=resolvedIdentity?rowIdentity(resolvedIdentity.row):null;
      const effectiveInput=priorIdentity&&(input.id||resolvedIdentity?.redirected)?{...input,subtype:input.subtype??priorIdentity.subtype,projectId:input.projectId==null?priorIdentity.projectId:input.projectId,datasetId:input.datasetId==null?priorIdentity.datasetId:input.datasetId}:input;
      const conflicting = priorIdentity?.kind==='entity' && entityIdentityConflict(priorIdentity,effectiveInput);
      if(conflicting){
        if((input.id && input.id===resolvedIdentity?.objectId) || resolvedIdentity?.redirected) throw Object.assign(new Error(conflicting),{statusCode:409});
        // Equal names cannot erase a contradictory identity, classification or scope.
        canonicalKey += ':identity:' + sha256(stringify({anchors:identityAnchors(input.identifiers),type:input.subtype,project:input.projectId,dataset:input.datasetId,label:incomingLabel})).slice(0,20);
        resolvedIdentity=this.resolveWorldMemoryObjectIdentity({canonicalKey});
      }
      if(!resolvedIdentity && !options?.newOperatorRecord){
        const anchored=findAnchoredEntity(this.db,identityAnchorsAdmissible?input:{...input,identifiers:{}});
        if(anchored){resolvedIdentity={objectId:String(anchored.id),canonicalKey:String(anchored.canonical_key),row:anchored,redirected:true};identityBasis=identityAnchors(input.identifiers).length?'shared_namespaced_identifier':'operator_approved_alias';}
      }
    }
    const redirected = Boolean(resolvedIdentity?.redirected);
    if (resolvedIdentity) canonicalKey = resolvedIdentity.canonicalKey;
    // Canonical identity wins over a caller-local id. This is essential during
    // legacy cutover, where the same real object can already exist under both.
    const existingByKey = this.db.prepare('SELECT * FROM intel_world_memory_objects WHERE canonical_key = ? LIMIT 1').get(canonicalKey) as any;
    const existingById = input.id
      ? this.db.prepare('SELECT * FROM intel_world_memory_objects WHERE id = ? LIMIT 1').get(input.id) as any
      : null;
    if (existingByKey && existingById && String(existingByKey.id) !== String(existingById.id)
      && !redirected) {
      throw Object.assign(new Error('Object id and canonical key refer to different Unified Memory objects.'), { statusCode: 409 });
    }
    const existing = existingByKey || existingById;
    const at = nowIso();
    const objectId = resolvedIdentity?.objectId || existing?.id || input.id || `wmobj_${sha256(canonicalKey).slice(0, 24)}`;
    const existingRow = resolvedIdentity?.row || existing;
    if (existingRow?.deleted_reason && /^merged_into:/i.test(String(existingRow.deleted_reason)) && !redirected) {
      throw Object.assign(new Error('Merged Unified Memory objects cannot be reactivated without a canonical redirect.'), { statusCode: 409 });
    }
    if (options?.newOperatorRecord ? existingRow || !canonicalKey.startsWith('operator-entity:')
      : canonicalKey.startsWith('operator-entity:') || String(existingRow?.canonical_key || '').startsWith('operator-entity:')) {
      throw Object.assign(Error('Reopen the entity editor before making changes to this record.'), {statusCode:409});
    }
    const sportsWrite=source?.extractionMethod==='sports-desk-project';
    if (sportsWrite && (redirected || (existingRow && (existingRow.deleted_at || existingRow.review_status==='rejected'
      || existingRow.quarantine_status!=='clear' || existingRow.kind!==input.kind || existingRow.subtype!==input.subtype)))) {
      throw sectionUnavailable();
    }
    const marketWrite=source?.extractionMethod==='stock-workspace-project';
    const snapshot=marketWrite && input.subtype==='market_workspace_snapshot';
    if (marketWrite && existingRow && (existingRow.deleted_at || existingRow.review_status==='rejected'
      || existingRow.quarantine_status!=='clear' || (snapshot&&redirected))) {
      throw Object.assign(Error('A market record is unavailable for automatic updates.'),{statusCode:409});
    }
    const priorMarket = snapshot && existingRow ? parseJson<Record<string,unknown>>(existingRow.metadata_json,{}) : null;
    const late = !!priorMarket && Number(priorMarket.marketOrder)>Number(metadata.marketOrder);
    const authoritativeKind = redirected && existingRow ? String(existingRow.kind) : input.kind;
    const authoritativeSubtype = redirected && existingRow
      ? String(existingRow.subtype || '')
      : String(input.subtype || existing?.subtype || '');
    const authoritativeLabel = (redirected || late || sportsWrite) && existingRow
      ? String(existingRow.display_label || label)
      : label;
    const aliases = Array.from(new Set([
      ...(existingRow ? parseJson<string[]>(existingRow.aliases_json, []) : []),
      ...(redirected && incomingLabel !== authoritativeLabel ? [incomingLabel] : []),
      ...(input.aliases || []),
    ].map(String).filter((value) => value && value !== authoritativeLabel))).slice(0, 128);
    const identifiers = { ...(existingRow ? parseJson<Record<string, string>>(existingRow.identifiers_json, {}) : {}), ...(input.identifiers || {}) };
    const nextMetadata = { ...(existingRow ? parseJson<Record<string, unknown>>(existingRow.metadata_json, {}) : {}) };
    if(snapshot && !late) clearMarketPresentation(nextMetadata);
    // A new Files edition replaces its attachment set, including an empty set.
    // Keep operator notes, edits, and earlier versions of the source intact.
    if(!late&&!redirected&&source?.extractionMethod==='library-source-project'&&metadata.savedFile===true&&
       nextMetadata.originSourceId===source.sourceId&&metadata.originSourceId===source.sourceId&&
       metadata.librarySourceRevision!==nextMetadata.librarySourceRevision){
      for(const key of ['originalId','originalIds','retainedPayloadOriginalId'])delete nextMetadata[key];
    }
    if(late) Object.assign(identifiers,parseJson<Record<string,string>>(existingRow.identifiers_json,{}));
    if(!late) Object.entries(metadata).forEach(([key, value]) => {
      if(snapshot && key==='symbols') nextMetadata.symbols=value;
      const isEmpty = value == null || value === '' || (Array.isArray(value) && value.length === 0);
      if (!isEmpty || (Array.isArray(value) && options?.replaceEmptyLists?.includes(key))) nextMetadata[key] = value;
    });
    const existingDescription = String(existingRow?.description || '').trim();
    const incomingDescription = String(input.description || '').trim();
    const operatorDescription=existingRow&&parseJson<Record<string,unknown>>(existingRow.metadata_json,{}).descriptionBasis==='operator';
    // A newer version of one registry dataset speaks for the text an earlier version gave.
    const sameDescriptionSource=source?.sourceId&&(nextMetadata.descriptionSourceId===source.sourceId||(datasetOfSource(source.sourceId)!==null&&datasetOfSource(source.sourceId)===datasetOfSource(nextMetadata.descriptionSourceId)));
    // The one article record follows its head revision's publisher summary (F-095).
    const articleHead=input.kind==='evidence'&&String(metadata.upstreamId||'').startsWith('canonical-news-article:')&&/^canonical-news-(auto-)?promote$/.test(String(source?.extractionMethod||''));
    const authoritativeDescription=!source||(!operatorDescription&&(source.extractionMethod==='library-source-project'||source.extractionMethod==='canonical-news-actor-project'||source.extractionMethod==='sports-desk-project'||articleHead||snapshot||sameDescriptionSource));
    const replaceDescription=!late&&input.description!==undefined&&(authoritativeDescription||!existingDescription);
    const bestDescription=replaceDescription?incomingDescription:existingDescription;
    if(replaceDescription){nextMetadata.descriptionBasis=source?'source':'operator';if(source?.sourceId)nextMetadata.descriptionSourceId=source.sourceId;else delete nextMetadata.descriptionSourceId;}
    const projectId = existingRow?.project_id || input.projectId || null;
    const datasetId = existingRow?.dataset_id || input.datasetId || null;
    if (redirected && existingRow?.project_id && input.projectId && String(existingRow.project_id) !== String(input.projectId)) {
      throw Object.assign(new Error('Merged Unified Memory identities cannot cross project boundaries.'), { statusCode: 409 });
    }
    if (redirected && existingRow?.dataset_id && input.datasetId && String(existingRow.dataset_id) !== String(input.datasetId)) {
      throw Object.assign(new Error('Merged Unified Memory identities cannot cross dataset boundaries.'), { statusCode: 409 });
    }
    this.db.prepare(`
      INSERT INTO intel_world_memory_objects
      (id, canonical_key, kind, subtype, display_label, normalized_label, description, aliases_json, identifiers_json, metadata_json,
       project_id, dataset_id, sensitivity, confidence, review_status, epistemic_class, quarantine_status, created_at, updated_at, deleted_at, deleted_reason, revision)
      VALUES (?, ?, ?, ?, ?, lower(?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1)
      ON CONFLICT(id) DO UPDATE SET canonical_key = excluded.canonical_key, kind = excluded.kind, subtype = excluded.subtype,
        display_label = excluded.display_label, normalized_label = excluded.normalized_label, description = excluded.description,
        aliases_json = excluded.aliases_json, identifiers_json = excluded.identifiers_json, metadata_json = excluded.metadata_json,
        project_id = excluded.project_id, dataset_id = excluded.dataset_id, sensitivity = excluded.sensitivity,
        confidence = excluded.confidence, review_status = excluded.review_status,
        epistemic_class = excluded.epistemic_class, quarantine_status = excluded.quarantine_status, updated_at = excluded.updated_at,
        deleted_at = NULL, deleted_reason = NULL, revision = intel_world_memory_objects.revision + 1
    `).run(
      objectId, canonicalKey, authoritativeKind, authoritativeSubtype.slice(0, 120), authoritativeLabel, authoritativeLabel,
      bestDescription.slice(0, 20_000), stringify(aliases), stringify(identifiers), stringify(nextMetadata),
      projectId, datasetId,
      (redirected || marketWrite || sportsWrite) && existingRow
        ? this.stricterWorldMemorySensitivity(existingRow.sensitivity, input.sensitivity)
        : input.sensitivity || existing?.sensitivity || 'internal', Math.max(0, Math.min(1,
        this.worldMemoryConfidenceMode() === 'active'
          ? Number(input.confidence ?? existingRow?.confidence ?? 0.5)
          : Math.max(Number(input.confidence ?? 0.5), Number(existingRow?.confidence ?? 0.5))
      )),
      existingRow?.review_status === 'verified' ? 'verified' : input.reviewStatus || existingRow?.review_status || 'unreviewed',
      input.epistemicClass || existingRow?.epistemic_class || 'legacy_candidate',
      input.quarantineStatus || existingRow?.quarantine_status || 'clear',
      existingRow?.created_at || input.createdAt || at, at,
    );
    if (source?.sourceId && this.db.prepare('SELECT id FROM intel_world_memory_sources WHERE id = ?').get(source.sourceId)) {
      const existingSource = this.db.prepare(`
        SELECT local_reference, local_references_json
        FROM intel_world_memory_object_sources
        WHERE object_id = ? AND source_id = ? AND role = ?
      `).get(objectId, source.sourceId, source.role || 'derived_from') as any;
      const localReferences = Array.from(new Set([
        ...(existingSource ? parseJson<string[]>(existingSource.local_references_json, []) : []),
        ...(existingSource?.local_reference ? [String(existingSource.local_reference)] : []),
        ...(source.localReference ? [String(source.localReference)] : []),
      ].map((value) => value.trim()).filter(Boolean))).slice(0, 128);
      this.db.prepare(`
        INSERT INTO intel_world_memory_object_sources
        (object_id, source_id, role, confidence, extraction_method, provenance_json, local_reference, local_references_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(object_id, source_id, role) DO UPDATE SET confidence = excluded.confidence,
          extraction_method = excluded.extraction_method, provenance_json = excluded.provenance_json,
          local_reference = COALESCE(NULLIF(intel_world_memory_object_sources.local_reference, ''), excluded.local_reference),
          local_references_json = excluded.local_references_json, updated_at = excluded.updated_at
      `).run(objectId, source.sourceId, source.role || 'derived_from', Number(input.confidence ?? 0.7), source.extractionMethod || 'structured_projection', stringify(source.provenance || {}), localReferences[0] || null, stringify(localReferences), at, at);
    }
    this.writeWorldMemoryConfidenceContribution({
      targetType: 'object',
      targetId: objectId,
      sourceId: source?.sourceId || null,
      contributionType: source?.sourceId
        ? 'source_support'
        : input.reviewStatus === 'verified'
          ? 'operator_review'
          : 'legacy_baseline',
      direction: input.reviewStatus === 'rejected' ? -1 : 1,
      weight: input.reviewStatus === 'verified' ? 1.15 : 1,
      extractionScore: source?.sourceId ? 0.75 : 0.5,
      identityResolutionScore: canonicalKey ? 0.8 : 0.5,
      relationshipSupportScore: source?.sourceId ? 0.7 : 0.5,
      sourceReliabilityScore: Number(input.confidence ?? existing?.confidence ?? 0.5),
      evidenceHash: sportsWrite?'sports-section:v2':marketWrite?'market-edition:v2':`object-upsert:${source?.sourceId || 'manual'}:${source?.role || 'direct'}`,
      metadata: {
        role: source?.role || 'direct',
        extractionMethod: source?.extractionMethod || 'operator',
      },
    });
    if(input.kind==='entity'){
      // A model can propose an identifier. It cannot turn its own invented QID
      // into global merge authority merely by supplying the right string shape.
      const admitted = identityAnchorsAdmissible ? identityAnchors(input.identifiers) : [];
      if (admitted.length || resolvedIdentity?.row?.deleted_at) synchronizeEntityIdentity(this.db,objectId,admitted);
      else synchronizeEntitySearchAliases(this.db,objectId);
      const decision = !identityAnchorsAdmissible && identityAnchors(proposedIdentifiers).length
        ? 'proposed_identifier' : identityBasis;
      const receipt = identityAnchors(proposedIdentifiers).length && source?.sourceId
        ? this.db.prepare(`SELECT content_hash AS version, json_extract(metadata_json,'$.worldMemoryDelivery.generation') AS generation,
          json_extract(metadata_json,'$.worldMemoryDelivery.policyRevision') AS policy FROM intel_world_memory_sources WHERE id=?`).get(source.sourceId) as {version:string;generation:number|null;policy:string|null}|undefined
        : undefined;
      const basis = identityAnchorsAdmissible ? String(source?.provenance?.identityAnchorBasis || 'direct') : 'proposal';
      const admissionKey=sha256([input.canonicalKey||canonicalKey,input.id||'',source?.sourceId||'',source?.localReference||'',incomingLabel,decision,stringify(proposedIdentifiers||{}),ENTITY_IDENTITY_POLICY, basis, stringify(receipt||{})].join('|'));
      this.db.prepare(`INSERT INTO intel_world_memory_identity_admissions
        (admission_key,object_id,source_id,local_reference,original_label,identifiers_json,policy,basis,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(admission_key) DO UPDATE SET updated_at=excluded.updated_at`)
        .run(admissionKey,objectId,source?.sourceId||null,source?.localReference||null,incomingLabel,stringify(proposedIdentifiers||{}),ENTITY_IDENTITY_POLICY,decision,at,at);
      if (identityAnchors(proposedIdentifiers).length) {
        this.db.prepare(`INSERT OR IGNORE INTO intel_world_memory_identifier_receipts(
          admission_key, source_version, generation, policy_revision, producer, basis, proposed) VALUES(?,?,?,?,?,?,?)`)
          .run(admissionKey, receipt?.version ?? null, receipt?.generation ?? null, receipt?.policy ?? null,
            String(source?.extractionMethod || metadata.originClass || 'operator').slice(0,120), basis, identityAnchorsAdmissible ? 0 : 1);
      }
    }
    const row = this.db.prepare(`SELECT o.*, (SELECT COUNT(*) FROM intel_world_memory_object_sources os WHERE os.object_id = o.id) AS source_count FROM intel_world_memory_objects o WHERE o.id = ?`).get(objectId);
    return this.worldObjectFromRow(row);
  }

  approveWorldMemoryEntityAlias(objectId:string,alias:string,actor='operator'){
    const resolved=this.resolveWorldMemoryObjectIdentity({objectId});
    if(!resolved||resolved.row.deleted_at||resolved.row.kind!=='entity'||resolved.row.review_status==='rejected')throw Object.assign(new Error('An active entity is required.'),{statusCode:409});
    const normalized=normalizeEntityAlias(alias);
    if(!normalized||normalized.length>220)throw Object.assign(new Error('A readable alias is required.'),{statusCode:400});
    return this.db.transaction(()=>{
      const enrolled=this.db.prepare("INSERT OR IGNORE INTO intel_world_memory_identity_anchors(object_id,scheme,value) VALUES(?,'approved_alias',?)").run(resolved.objectId,normalized);
      // New full-name authority makes matching unresolved receipts eligible for
      // bounded repair again. Preserve their decisions, spans and live links. The coverage column is what repair reads; a
      // result still kept as text says the same inside, and a packed one stays packed. A mention left for review always
      // makes its receipt 'needs-review', so only those receipts are opened.
      if(enrolled.changes)this.db.prepare(`UPDATE intel_news_actor_projections SET coverage_version=0,
        result_json=CASE WHEN typeof(result_json)='text' THEN json_set(result_json,'$.coverageVersion',0) ELSE result_json END
        WHERE status='needs-review' AND EXISTS(SELECT 1 FROM json_each(cold_text(result_json),'$.mentions') mention WHERE json_extract(mention.value,'$.status')='review' AND lower(json_extract(mention.value,'$.rawText'))=lower(?))
        AND source_id IN (SELECT id FROM intel_world_memory_sources WHERE coalesce(project_id,'')=? AND coalesce(dataset_id,'')=?)`).run(alias.trim(),resolved.row.project_id||'',resolved.row.dataset_id||'');
      const aliases=Array.from(new Set([...parseJson<string[]>(resolved.row.aliases_json,[]),alias.trim()])).slice(0,128);
      this.db.prepare('UPDATE intel_world_memory_objects SET aliases_json=?,updated_at=?,revision=revision+1 WHERE id=?').run(stringify(aliases),nowIso(),resolved.objectId);
      this.db.prepare(`INSERT OR IGNORE INTO intel_world_memory_identity_admissions(admission_key,object_id,original_label,identifiers_json,policy,basis,created_at,updated_at)
        VALUES(?,?,?,'{}',?,?,?,?)`).run(sha256('alias:'+resolved.objectId+':'+normalized),resolved.objectId,alias.trim(),ENTITY_IDENTITY_POLICY,'operator_alias_approval:'+actor.slice(0,120),nowIso(),nowIso());
      synchronizeEntitySearchAliases(this.db,resolved.objectId);
      return this.getWorldMemoryObject(resolved.objectId);
    })();
  }

  replaceWorldMemoryEntityAliases(objectId:string,aliases:string[]){
    if(aliases.length>32||aliases.some(alias=>typeof alias!=='string'||alias.length>220))throw Object.assign(new Error('Choose up to 32 aliases of at most 220 characters.'),{statusCode:400});
    return this.db.transaction(()=>{
      const entity=this.getWorldMemoryObject(objectId);
      if(!entity||entity.kind!=='entity')throw Object.assign(new Error('An active entity is required.'),{statusCode:409});
      const cleaned=[...new Set(aliases.map(alias=>alias.trim()).filter(Boolean))];
      this.db.prepare("DELETE FROM intel_world_memory_identity_anchors WHERE object_id=? AND scheme='approved_alias'").run(entity.id);
      this.db.prepare('UPDATE intel_world_memory_objects SET aliases_json=?,updated_at=?,revision=revision+1 WHERE id=?').run(stringify(cleaned),nowIso(),entity.id);
      for(const alias of cleaned)this.approveWorldMemoryEntityAlias(entity.id,alias);
      synchronizeEntitySearchAliases(this.db,entity.id);
      return this.getWorldMemoryObject(entity.id);
    })();
  }

  listWorldMemoryMergeCorrections(){
    return (this.db.prepare(`SELECT m.id,m.actor,m.reason,m.created_at,c.reversed_at,m.primary_object_id,m.secondary_object_id,json_extract(m.report_json,'$.splitDecision.mode') AS correction_type,
      json_extract(c.before_json,'$.objects[0].display_label') AS first_label,
      json_extract(c.before_json,'$.objects[1].display_label') AS second_label
      FROM intel_world_memory_merge_corrections c JOIN intel_world_memory_object_merges m ON m.id=c.merge_id
      ORDER BY m.created_at DESC,m.id DESC LIMIT 12`).all() as any[]).map(row=>({id:String(row.id),correctionType:row.correction_type||null,actor:String(row.actor),reason:String(row.reason),createdAt:String(row.created_at),reversedAt:row.reversed_at?String(row.reversed_at):null,primaryObjectId:String(row.primary_object_id),secondaryObjectId:String(row.secondary_object_id),labels:[String(row.first_label),String(row.second_label)]}));
  }

  /** One transaction: a refused delete (another record still refers to the object) leaves its evidence in place too. */
  deleteWorldMemoryObject(objectId: string, input: { reason?: string; hard?: boolean } = {}): boolean {
    return this.db.transaction(() => this.deleteWorldMemoryObjectRows(objectId, input))();
  }

  /** Only called by the editor after checking every revision and attachment.
   * Invalidate derivations once for a whole import, including nested parents. */
  undoNewEditorRecords(ids:string[]) {
    if (!ids.length) return;
    if(!this.db.inTransaction||ids.length>40)throw Error('Undo requires an active edit.');
    for(const objectId of ids){
      if(!this.db.prepare('SELECT 1 FROM intel_world_memory_entity_edits WHERE object_id=? AND owned=1').get(objectId)
        ||!this.deleteWorldMemoryObjectRows(objectId,{reason:'editor_undo'},true))throw Object.assign(Error('The saved record has changed.'),{statusCode:409});
      this.db.prepare('DELETE FROM intel_world_memory_entity_inverse WHERE object_id=?').run(objectId);
      this.db.prepare('DELETE FROM intel_world_memory_entity_edits WHERE object_id=?').run(objectId);
    }
    this.syncDerivedWithdrawals(ids);
  }

  private deleteWorldMemoryObjectRows(objectId: string, input: { reason?: string; hard?: boolean },deferWithdrawal=false): boolean {
    const existing = this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE id = ?').get(objectId);
    if (!existing) return false;
    if (input.hard) {
      const relationIds = (this.db.prepare(`
        SELECT id FROM intel_world_memory_relations
        WHERE source_object_id = ? OR target_object_id = ?
      `).all(objectId, objectId) as any[]).map((row) => String(row.id));
      this.db.prepare("DELETE FROM intel_world_memory_confidence_contributions WHERE target_type = 'object' AND target_id = ?").run(objectId);
      if (relationIds.length) {
        this.db.prepare(`DELETE FROM intel_world_memory_confidence_contributions WHERE target_type = 'relation' AND target_id IN (${relationIds.map(() => '?').join(',')})`).run(...relationIds);
      }
      this.db.prepare('DELETE FROM intel_world_memory_objects WHERE id = ?').run(objectId);
      this.syncDerivedWithdrawals([objectId]);
      return true;
    }
    const at = nowIso();
    this.db.prepare('UPDATE intel_world_memory_objects SET deleted_at = ?, deleted_reason = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
      .run(at, String(input.reason || 'operator_archived').slice(0, 240), at, objectId);
    this.db.prepare('UPDATE intel_world_memory_relations SET deleted_at = ?, deleted_reason = ?, updated_at = ?, revision = revision + 1 WHERE +deleted_at IS NULL AND (source_object_id = ? OR target_object_id = ?)')
      .run(at, 'endpoint_archived', at, objectId, objectId);
    if(!deferWithdrawal)this.syncDerivedWithdrawals([objectId]);
    return true;
  }

  private derivedWithdrawalDepth = 0;
  /** F-043/F-076: a record derived from others (metadata.parentRecords) is withdrawn
   * when any parent record or source is no longer live, together with its own sources
   * so its text leaves retrieval too; it returns only when every parent is live again
   * and it was withdrawn for that reason. Chains follow through the same owners. */
  private syncDerivedWithdrawals(parentIds: string[]) {
    const ids = [...new Set(parentIds.filter(Boolean))].slice(0, 200);
    if (!ids.length || this.derivedWithdrawalDepth > 8) return;
    const derived = this.db.prepare(`SELECT id, deleted_at, deleted_reason, json_extract(metadata_json,'$.parentRecords') parents FROM intel_world_memory_objects
      WHERE json_extract(metadata_json,'$.parentRecords') IS NOT NULL AND (${ids.map(() => "instr(json_extract(metadata_json,'$.parentRecords'),?)>0").join(' OR ')}) LIMIT 500`)
      .all(...ids.map((id) => JSON.stringify(id))) as Array<{ id: string; deleted_at: string | null; deleted_reason: string | null; parents: string }>;
    const objectLive = this.db.prepare("SELECT 1 FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL AND review_status!='rejected' AND COALESCE(quarantine_status,'clear')='clear'");
    const sourceLive = this.db.prepare("SELECT 1 FROM intel_world_memory_sources WHERE id=? AND deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear'");
    this.derivedWithdrawalDepth++;
    try {
      for (const row of derived) {
        const parents = parseJson<Array<{ objectId?: string; sources?: Array<{ sourceId?: string }> }>>(row.parents, []);
        // A parent is a record with its sources, or a source-only observation (saved
        // connector evidence has no canonical object); an empty parent is never live.
        const live = parents.every((parent) => (parent.objectId ? Boolean(objectLive.get(parent.objectId)) : Boolean(parent.sources?.length))
          && (parent.sources || []).every((source) => Boolean(source.sourceId && sourceLive.get(source.sourceId))));
        const ownSources = (this.db.prepare('SELECT source_id FROM intel_world_memory_object_sources WHERE object_id=?').all(row.id) as any[]).map((item) => String(item.source_id));
        if (!live && !row.deleted_at) {
          const at = nowIso();
          this.db.prepare("UPDATE intel_world_memory_objects SET deleted_at=?, deleted_reason='parent_withdrawn', updated_at=?, revision=revision+1 WHERE id=?").run(at, at, row.id);
          for (const sourceId of ownSources) this.deleteWorldMemorySource(sourceId, { reason: 'parent_withdrawn' });
          this.syncDerivedWithdrawals([row.id, ...ownSources]);
        } else if (live && row.deleted_reason === 'parent_withdrawn') {
          for (const sourceId of ownSources) {
            const own = this.db.prepare('SELECT deleted_reason FROM intel_world_memory_sources WHERE id=?').get(sourceId) as { deleted_reason?: string } | undefined;
            if (own?.deleted_reason === 'parent_withdrawn') this.restoreWorldMemorySource(sourceId);
          }
          this.db.prepare("UPDATE intel_world_memory_objects SET deleted_at=NULL, deleted_reason=NULL, updated_at=?, revision=revision+1 WHERE id=? AND deleted_reason='parent_withdrawn'").run(nowIso(), row.id);
          this.syncDerivedWithdrawals([row.id, ...ownSources]);
        }
      }
    } finally { this.derivedWithdrawalDepth--; }
  }

  /** Only an active listing backs current participation. A transfer changes
   * two listings at most. Re-evaluate their edges using the reverse index. */
  private refreshSportsLinks(changed?:Set<string>) {
    if (!changed?.size) return;
    const linked = this.db.prepare(`SELECT DISTINCT r.id FROM intel_world_memory_relation_sources rs
      JOIN intel_world_memory_relations r ON r.id=rs.relation_id
      WHERE rs.source_id IN (${Array.from(changed,()=>'?').join(',')}) AND r.status='draft'
        AND r.quarantine_status='clear'`).all(...changed) as {id:string}[];
    for (const {id} of linked) {
      if (!this.refreshWorldMemoryRelationEvidence(id)) {
        const at=nowIso();
        this.db.prepare(`UPDATE intel_world_memory_relations SET deleted_at=?,deleted_reason='source_replaced',
          updated_at=?,revision=revision+1 WHERE id=? AND deleted_at IS NULL`).run(at,at,id);
      }
    }
  }

  private refreshWorldMemoryRelationEvidence(relationId: string) {
    // A source lifecycle change cannot undo an operator archive or a reviewed rejection.
    const state=this.db.prepare('SELECT status,deleted_at,deleted_reason FROM intel_world_memory_relations WHERE id=?')
      .get(relationId) as {status:string;deleted_at:string|null;deleted_reason:string|null}|undefined;
    if (!state || (state.deleted_at && !['source_deleted','source_hard_deleted','source_replaced'].includes(state.deleted_reason||''))) return false;
    if (state.status==='rejected') return true;
    const sourceRows = this.db.prepare(`
      SELECT rs.confidence, rs.evidence_json, rs.provenance_json, rs.source_id
      FROM intel_world_memory_relation_sources rs
      JOIN intel_world_memory_sources source ON source.id = rs.source_id
      WHERE rs.relation_id = ? AND source.deleted_at IS NULL
        AND (source.id NOT GLOB 'sports-desk:v2:*' OR (source.quarantine_status='clear' AND source.sensitivity='public'
          AND EXISTS (SELECT 1 FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id
            WHERE os.source_id=source.id AND o.deleted_at IS NULL AND o.quarantine_status='clear' AND o.review_status<>'rejected'
              AND os.extraction_method='sports-desk-project' AND source.id IN (
                json_extract(o.metadata_json,'$.sportsSections.listing.sourceId'),
                json_extract(o.metadata_json,'$.sportsSections.profile.sourceId')))))
      ORDER BY rs.updated_at DESC
    `).all(relationId) as Array<{
      confidence: number;
      evidence_json: string;
      provenance_json: string;
      source_id: string;
    }>;
    this.db.prepare(`
      UPDATE intel_world_memory_confidence_contributions
      SET is_active = 0, updated_at = ?
      WHERE target_type = 'relation'
        AND target_id = ?
        AND contribution_type = 'source_support'
    `).run(nowIso(), relationId);
    if (sourceRows.length === 0) {
      this.recalculateWorldMemoryConfidence('relation', relationId);
      return false;
    }
    // A source restore can make a previously source-deleted relationship live
    // again. Reactivate the target before rebuilding its confidence entries;
    // writeWorldMemoryConfidenceContribution intentionally rejects deleted
    // targets, so doing this later caused restore to throw a false 404.
    const relationTarget = this.db.prepare('SELECT id FROM intel_world_memory_relations WHERE id = ?').get(relationId);
    if (!relationTarget) return false;
    this.db.prepare(`
      UPDATE intel_world_memory_relations
      SET deleted_at = NULL, deleted_reason = NULL, updated_at = ?
      WHERE id = ?
    `).run(nowIso(), relationId);
    const evidence = sourceRows.flatMap((row) => (
      parseJson<Array<Record<string, unknown>>>(row.evidence_json, [])
    ));
    const uniqueEvidence = Array.from(
      new Map(evidence.map((entry) => [sha256(stringify(entry)), entry])).values(),
    ).slice(0, 256);
    const dependencyGroups = new Set<string>();
    const workspaces = new Set<string>();
    for (const row of sourceRows) {
      const provenance=parseJson<Record<string,unknown>>(row.provenance_json,{});
      const edition=provenance.basis==='explicit_snapshot_membership' && typeof provenance.workspace==='string'
          && provenance.workspace.startsWith('market-workspace:') ? provenance.workspace : '';
      if(edition && workspaces.has(edition)) continue;
      if(edition) workspaces.add(edition);
      const contribution = this.writeWorldMemoryConfidenceContribution({
        targetType: 'relation',
        targetId: relationId,
        sourceId: row.source_id,
        contributionType: 'source_support',
        direction: 1,
        weight: 1,
        extractionScore: 0.75,
        identityResolutionScore: 0.7,
        relationshipSupportScore: Math.max(0, Math.min(1, Number(row.confidence ?? 0.5))),
        sourceReliabilityScore: Math.max(0, Math.min(1, Number(row.confidence ?? 0.5))),
        evidenceHash: edition?'market-membership:v2':`relation-source:${relationId}:${row.source_id}`,
        metadata: provenance,
      }, { recalculate: false }).contribution;
      dependencyGroups.add(contribution.dependencyGroupId);
    }
    const existing = this.db.prepare('SELECT metadata_json FROM intel_world_memory_relations WHERE id = ?').get(relationId) as any;
    const metadata = {
      ...(existing ? parseJson<Record<string, unknown>>(existing.metadata_json, {}) : {}),
      independentSourceCount: dependencyGroups.size,
      evidenceCount: uniqueEvidence.length,
      confidenceBasis: 'dependency_group_evidence_v1',
      calibratedProbability: false,
    };
    this.db.prepare(`
      UPDATE intel_world_memory_relations
      SET evidence_json = ?,
          origin_source_id = ?,
          metadata_json = ?,
          updated_at = ?,
          deleted_at = NULL,
          deleted_reason = NULL,
          revision = revision + 1
      WHERE id = ?
    `).run(
      stringify(uniqueEvidence),
      sourceRows[0].source_id,
      stringify(metadata),
      nowIso(),
      relationId,
    );
    this.recalculateWorldMemoryConfidence('relation', relationId);
    return true;
  }

  upsertWorldMemoryRelation(input: Partial<WorldMemoryRelation> & Pick<WorldMemoryRelation, 'sourceObjectId' | 'targetObjectId' | 'relationType'>, marketMembership=false, sportsMembership=false, owner?:typeof editorCreation) {
    const sourceResolution = this.resolveWorldMemoryObjectIdentity({ objectId: input.sourceObjectId });
    const targetResolution = this.resolveWorldMemoryObjectIdentity({ objectId: input.targetObjectId });
    const sourceObjectId = sourceResolution?.objectId || input.sourceObjectId;
    const targetObjectId = targetResolution?.objectId || input.targetObjectId;
    if (sourceObjectId === targetObjectId) throw Object.assign(new Error('A relation requires two distinct objects.'), { statusCode: 400 });
    const endpoints = this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE id IN (?, ?) AND deleted_at IS NULL').all(sourceObjectId, targetObjectId) as any[];
    if (endpoints.length !== 2) throw Object.assign(new Error('Relation endpoints must exist in Unified Memory.'), { statusCode: 409 });
    const direction = input.direction === 'symmetric' ? 'symmetric' : 'directed';
    const endpointsRedirected = Boolean(sourceResolution?.redirected || targetResolution?.redirected);
    const relationKey = input.relationKey && !endpointsRedirected
      ? input.relationKey
      : canonicalWorldMemoryRelationKey({ ...input, sourceObjectId, targetObjectId, direction });
    const existing = this.db.prepare('SELECT * FROM intel_world_memory_relations WHERE relation_key = ? OR id = ? LIMIT 1').get(relationKey, input.id || '') as any;
    // Check the requested and stored identities. The generic POST and PATCH
    // both accept IDs, so checking only the proposed key is insufficient.
    if(input.id&&existing&&existing.id!==input.id&&this.db.prepare('SELECT 1 FROM intel_world_memory_relations WHERE id=?').get(input.id))
      throw Object.assign(Error('The relation ID and key identify different connections.'),{statusCode:409});
    if (owner===editorCreation) {
      if (!this.db.inTransaction || existing || input.id || endpointsRedirected || !editorKey(relationKey)) editorCollision();
    } else if (editorKey(input.relationKey) || editorKey(relationKey) || editorKey(existing?.relation_key)
      || existing?.hierarchy_scheme==='operator_branch') editorCollision();
    if (sportsMembership && (endpointsRedirected || this.db.prepare(`SELECT 1 FROM intel_world_memory_objects
      WHERE id IN (?,?) AND (review_status='rejected' OR quarantine_status<>'clear')`).get(sourceObjectId,targetObjectId))) throw sectionUnavailable();
    if((marketMembership || sportsMembership) && existing && (existing.status==='rejected'||existing.quarantine_status!=='clear'
      || (existing.deleted_at && !(sportsMembership && existing.deleted_reason==='source_replaced') && !['source_deleted','source_hard_deleted'].includes(existing.deleted_reason)))) {
      throw Object.assign(Error('The saved membership was removed or rejected.'),{statusCode:409});
    }
    const previousMembership=marketMembership && existing && parseJson<Record<string,unknown>>(existing.metadata_json,{});
    const repeat=previousMembership && !existing.deleted_at && previousMembership.basis==='explicit_snapshot_membership'
      && previousMembership.workspace===input.metadata?.workspace && !input.evidence?.length;
    const at = nowIso();
    const relationId = existing?.id || input.id || (owner===editorCreation
      ? `wmrel_${crypto.randomUUID()}` : `wmrel_${sha256(relationKey).slice(0, 24)}`);
    const evidence = [...(existing ? parseJson<Array<Record<string, unknown>>>(existing.evidence_json, []) : []), ...(input.evidence || [])];
    const uniqueEvidence = Array.from(new Map(evidence.map((entry) => [sha256(stringify(entry)), entry])).values()).slice(0, 256);
    const baseConfidence = Math.max(0, Math.min(1, Number(input.confidence ?? existing?.confidence ?? 0.5)));
    const calibratedConfidence = baseConfidence;
    this.db.prepare(`
      INSERT INTO intel_world_memory_relations
      (id, relation_key, source_object_id, target_object_id, relation_type, direction, label, description, confidence, status,
       evidence_json, origin_source_id, metadata_json, epistemic_status, validation_status, quarantine_status, created_at, updated_at, deleted_at, deleted_reason, revision)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1)
      ON CONFLICT(id) DO UPDATE SET relation_key = excluded.relation_key, source_object_id = excluded.source_object_id,
        target_object_id = excluded.target_object_id, relation_type = excluded.relation_type, direction = excluded.direction,
        label = excluded.label, description = excluded.description, confidence = excluded.confidence, status = excluded.status,
        evidence_json = excluded.evidence_json, origin_source_id = COALESCE(excluded.origin_source_id, origin_source_id),
        metadata_json = excluded.metadata_json, epistemic_status = excluded.epistemic_status,
        validation_status = excluded.validation_status, quarantine_status = excluded.quarantine_status,
        updated_at = excluded.updated_at, deleted_at = NULL, deleted_reason = NULL,
        revision = intel_world_memory_relations.revision + 1
    `).run(
      relationId, relationKey, sourceObjectId, targetObjectId, input.relationType, direction,
      input.label || input.relationType.replace(/_/g, ' '), input.description || existing?.description || '',
      calibratedConfidence, ((marketMembership || sportsMembership) && existing?.status) || input.status || existing?.status || 'draft',
      stringify(uniqueEvidence), input.originSourceId || existing?.origin_source_id || null,
       stringify({ ...(existing ? parseJson(existing.metadata_json, {}) : {}), ...(input.metadata || {}),
         suppliedConfidence:typeof input.confidence==='number'&&Number.isFinite(input.confidence)?baseConfidence:existing?parseJson<Record<string,unknown>>(existing.metadata_json,{}).suppliedConfidence:undefined,
         confidenceOrigin: typeof input.confidence==='number'&&Number.isFinite(input.confidence)
           ? 'supplied' : existing ? parseJson<Record<string,unknown>>(existing.metadata_json, {}).confidenceOrigin || 'legacy_unknown' : 'unassessed' }),
       input.epistemicStatus || existing?.epistemic_status || String(input.metadata?.epistemicStatus || 'provisional'),
       input.validationStatus || existing?.validation_status || String(input.metadata?.validationStatus || 'legacy_unvalidated'),
       input.quarantineStatus || existing?.quarantine_status || 'clear',
       existing?.created_at || input.createdAt || at, at,
    );
    if (input.originSourceId && this.db.prepare('SELECT id FROM intel_world_memory_sources WHERE id = ? AND deleted_at IS NULL').get(input.originSourceId)) {
      this.db.prepare(`
        INSERT INTO intel_world_memory_relation_sources
          (relation_id, source_id, confidence, evidence_json, provenance_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(relation_id, source_id) DO UPDATE SET confidence = excluded.confidence,
          evidence_json = excluded.evidence_json, provenance_json = excluded.provenance_json, updated_at = excluded.updated_at
      `).run(
        relationId, input.originSourceId, baseConfidence, stringify(input.evidence || []),
        stringify(input.metadata || {}), existing?.created_at || input.createdAt || at, at,
      );
      if (repeat) {
        // A new immutable version adds exactly one receipt. Never re-parse or rewrite every past poll.
        this.writeWorldMemoryConfidenceContribution({targetType:'relation',targetId:relationId,sourceId:input.originSourceId,
          contributionType:'source_support',direction:1,weight:1,extractionScore:.75,identityResolutionScore:.7,
          relationshipSupportScore:.5,sourceReliabilityScore:.5,evidenceHash:'market-membership:v2',metadata:input.metadata});
      } else this.refreshWorldMemoryRelationEvidence(relationId);
    } else {
      this.writeWorldMemoryConfidenceContribution({
        targetType: 'relation',
        targetId: relationId,
        contributionType: input.status === 'verified' ? 'operator_review' : 'legacy_baseline',
        direction: input.status === 'rejected' ? -1 : 1,
        weight: input.status === 'verified' ? 1.15 : 1,
        extractionScore: 0.5,
        identityResolutionScore: 0.7,
        relationshipSupportScore: baseConfidence,
        sourceReliabilityScore: baseConfidence,
        evidenceHash: `relation-upsert:${relationKey}`,
        metadata: { relationType: input.relationType },
      });
    }
    return this.worldRelationFromRow(this.db.prepare('SELECT * FROM intel_world_memory_relations WHERE id = ?').get(relationId));
  }

  getWorldMemoryRelation(relationId: string, includeDeleted = false) {
    return readWorldMemoryRelation({db:this.db,relationFromRow:row=>this.worldRelationFromRow(row)},relationId,includeDeleted);
  }

  deleteWorldMemoryRelation(relationId: string, reason = 'operator_archived') {
    const at = nowIso();
    if (this.db.prepare('SELECT 1 FROM intel_world_memory_relations WHERE id = ? AND deleted_at IS NULL').get(relationId)) this.keepStartingConfidenceInLedger('relation', relationId);
    this.db.prepare(`
      UPDATE intel_world_memory_confidence_contributions
      SET is_active = 0, updated_at = ?
      WHERE target_type = 'relation' AND target_id = ?
    `).run(at, relationId);
    this.dropConfidenceTotals('relation', relationId);
    return this.db.prepare('UPDATE intel_world_memory_relations SET deleted_at = ?, deleted_reason = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
      .run(at, reason.slice(0, 240), at, relationId).changes > 0;
  }

  // Sub-entities (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md). Hierarchy edges are relations of this owner; the
  // rules, the derived closure and the reads live in ./hierarchy. Each call here is one transaction.
  private hierarchyWriteOwner(owner?:typeof editorCreation): HierarchyWriteOwner {
    return { db: this.db,
      resolveObjectId: (objectId) => { const resolved = this.resolveWorldMemoryObjectIdentity({ objectId }); return resolved && !resolved.row?.deleted_at ? resolved.objectId : null; },
      upsertRelation: (input) => this.upsertWorldMemoryRelation(input,false,false,owner) };
  }

  private hierarchyReadOwner(): HierarchyReadOwner {
    return { db: this.db, writable: !this.db.readonly, graphRevision: () => this.getWorldMemoryGraphRevision(), onStale: () => this.scheduleHierarchyRebuildIfStale() };
  }

  /** A write or read that found the index stale (too large a change for one step, or a missing index on a large
   * store) starts the background sliced rebuild; reads use the labelled walk until it finishes. */
  private scheduleHierarchyRebuildIfStale() {
    if (!this.db.readonly && hierarchyClosureNeedsBackgroundRebuild(this.db)) scheduleHierarchyClosureRebuild(this.db);
  }

  /** Start-up check: build the closure when missing or from another contract version, then apply any queue left by
   * writers. A failure leaves the index not ready, so reads use the labelled fallback; it never blocks opening. */
  private refreshWorldMemoryHierarchyOnOpen() {
    try { refreshHierarchyClosure(this.db); this.scheduleHierarchyRebuildIfStale(); }
    catch (error) { console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'hierarchy-closure-open-failed', message: String((error as Error)?.message || error).slice(0, 200) })); }
  }

  linkWorldMemoryHierarchy(input: HierarchyLinkInput, owner?:typeof editorCreation) {
    const result = this.db.transaction(() => linkHierarchy(this.hierarchyWriteOwner(owner), input))();
    this.scheduleHierarchyRebuildIfStale();
    return result;
  }

  linkAdmittedWorldMemoryHierarchy(claims: HierarchyClaim[]) {
    const result = this.db.transaction(() => linkAdmittedHierarchy(this.hierarchyWriteOwner(), claims))();
    this.scheduleHierarchyRebuildIfStale();
    return result;
  }

  closeWorldMemoryHierarchyLink(input: { relationId: string; validTo: string; reason: string }) {
    const result = this.db.transaction(() => closeHierarchyLink(this.hierarchyWriteOwner(), input))();
    this.scheduleHierarchyRebuildIfStale();
    return result;
  }

  reviewWorldMemoryHierarchyLink(input: { relationId: string; decision: 'accept' | 'reject' | 'supersede' | 'dispute'; reason?: string }) {
    const result = this.db.transaction(() => reviewHierarchyLink(this.hierarchyWriteOwner(), input))();
    this.scheduleHierarchyRebuildIfStale();
    return result;
  }

  declareWorldMemoryHierarchyCoverage(input: { parentId: string; scheme: string; childLevel?: string | null; expectedCount: number; sourceId: string; asOf?: string | null }) {
    return this.db.transaction(() => declareHierarchyCoverage(this.hierarchyWriteOwner(), input))();
  }

  readWorldMemoryHierarchyLinks(objectId: string, input: Parameters<typeof readHierarchyLinks>[2]) {
    return readHierarchyLinks(this.hierarchyReadOwner(), objectId, input);
  }

  /** Organisations connected through relations between their people: computed on read, labelled derived, never stored. */
  readWorldMemoryDerivedConnections(objectId: string) {
    return readDerivedConnections(this.db, objectId);
  }

  readWorldMemoryHierarchyAncestors(objectId: string, options: Parameters<typeof readHierarchyAncestors>[2] = {}) {
    return readHierarchyAncestors(this.hierarchyReadOwner(), objectId, options);
  }

  readWorldMemoryHierarchyDescendants(objectId: string, options: Parameters<typeof readHierarchyDescendants>[2] = {}) {
    return readHierarchyDescendants(this.hierarchyReadOwner(), objectId, options);
  }

  expandWorldMemoryHierarchyScope(scope: HierarchyScope) {
    return expandHierarchyScope(this.hierarchyReadOwner(), scope);
  }

  rollupWorldMemoryHierarchy(input: { parentId: string; scheme: string; measure: HierarchyMeasure; values: HierarchyMeasureValue[]; asOf?: string }) {
    return rollupHierarchyMeasure(this.hierarchyReadOwner(), input);
  }

  readWorldMemoryHierarchyParents(objectIds: string[], input: Parameters<typeof readHierarchyParentsBatch>[2] = {}) {
    return readHierarchyParentsBatch(this.hierarchyReadOwner(), objectIds, input);
  }

  readWorldMemoryRecordsInHierarchyScope(input: Parameters<typeof readRecordsInHierarchyScope>[1]) {
    return readRecordsInHierarchyScope(this.hierarchyReadOwner(), input);
  }

  readWorldMemoryIssuerFamily(issuerId: string, input: Parameters<typeof readIssuerFamily>[2] = {}) {
    return readIssuerFamily(this.hierarchyReadOwner(), issuerId, input);
  }

  readWorldMemoryHierarchyState() {
    return readHierarchyClosureState(this.db);
  }

  rebuildWorldMemoryHierarchyClosure() {
    return rebuildHierarchyClosure(this.db);
  }

  private insertWorldMemoryObjectRedirect(secondaryRow: any, primaryRow: any, mergeId: string, at: string) {
    const target = this.resolveWorldMemoryObjectIdentity({ objectId: primaryRow.id, canonicalKey: primaryRow.canonical_key });
    if (!target || target.row.deleted_at) {
      throw Object.assign(new Error('A merge target must be an active Unified Memory object.'), { statusCode: 409 });
    }
    if (target.objectId === String(secondaryRow.id)) {
      throw Object.assign(new Error('A merge would create a World Memory identity redirect cycle.'), { statusCode: 409 });
    }
    const existing = this.findWorldMemoryObjectRedirect({
      objectId: secondaryRow.id,
      canonicalKey: secondaryRow.canonical_key,
    });
    if (existing) {
      if (String(existing.target_object_id) !== target.objectId || String(existing.target_canonical_key) !== target.canonicalKey) {
        throw Object.assign(new Error('A merged object already redirects to a different Unified Memory identity.'), { statusCode: 409 });
      }
      return existing;
    }
    this.db.prepare(`
      INSERT INTO intel_world_memory_object_redirects
        (source_object_id, source_canonical_key, target_object_id, target_canonical_key, merge_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      secondaryRow.id,
      secondaryRow.canonical_key,
      target.objectId,
      target.canonicalKey,
      mergeId,
      at,
      at,
    );
    return this.findWorldMemoryObjectRedirect({ objectId: secondaryRow.id });
  }

  private worldMemoryMergeResultFromAudit(row: any) {
    const object = this.getWorldMemoryObject(String(row.primary_object_id));
    if (!object) throw Object.assign(new Error('The recorded Unified Memory merge target is no longer active.'), { statusCode: 409 });
    return {
      object,
      report: {
        ...parseJson<Record<string, unknown>>(row.report_json, {}),
        primaryObjectId: String(row.primary_object_id),
        secondaryObjectId: String(row.secondary_object_id),
        idempotent: true,
      },
    };
  }

  private mergeWorldMemoryObjectsInTransaction(input: {
    primaryObjectId: string;
    secondaryObjectId: string;
    actor?: string;
    reason?: string;
    candidateId?: string;
    /** 'primary' keeps the surviving record's description (a canonical article's head
     * summary); every merged record and source revision keeps its own. */
    description?: 'combine' | 'primary';
  }) {
    const prior = this.db.prepare(`
      SELECT m.* FROM intel_world_memory_object_merges m
      LEFT JOIN intel_world_memory_merge_corrections c ON c.merge_id=m.id
      WHERE primary_object_id = ? AND secondary_object_id = ? AND c.reversed_at IS NULL
      ORDER BY m.created_at DESC LIMIT 1
    `).get(input.primaryObjectId, input.secondaryObjectId) as any;
    if (prior) return this.worldMemoryMergeResultFromAudit(prior);

    const primaryResolution = this.resolveWorldMemoryObjectIdentity({ objectId: input.primaryObjectId });
    const secondaryResolution = this.resolveWorldMemoryObjectIdentity({ objectId: input.secondaryObjectId });
    const primaryRow = primaryResolution?.row;
    const secondaryRow = secondaryResolution?.row;
    if (!primaryRow || !secondaryRow || primaryRow.deleted_at || secondaryRow.deleted_at) {
      throw Object.assign(new Error('Both merge objects must exist in Unified Memory.'), { statusCode: 404 });
    }
    if (String(primaryRow.id) === String(secondaryRow.id)) {
      return {
        object: this.getWorldMemoryObject(String(primaryRow.id)),
        report: {
          primaryObjectId: String(primaryRow.id),
          secondaryObjectId: String(secondaryRow.id),
          rewiredRelations: 0,
          removedSelfRelations: 0,
          deduplicatedRelations: 0,
          idempotent: true,
          candidateId: input.candidateId,
        },
      };
    }

    checkEditorOwnership(this.db,[primaryRow.id,secondaryRow.id]);
    const secondarySubtype = String(secondaryRow.subtype || '').toLowerCase();
    const isSafeLocationPromotion = primaryRow.kind === 'location'
      && secondaryRow.kind === 'entity'
      && primaryRow.normalized_label === secondaryRow.normalized_label
      && !/(?:person|organization|company|agency)/.test(secondarySubtype);
    if (primaryRow.kind !== secondaryRow.kind && !isSafeLocationPromotion) {
      throw Object.assign(new Error('Only objects of the same canonical kind, or an exact generic-to-location promotion, can be merged.'), { statusCode: 409 });
    }
    if (primaryRow.project_id && secondaryRow.project_id && String(primaryRow.project_id) !== String(secondaryRow.project_id)) {
      throw Object.assign(new Error('Unified Memory identities cannot cross project boundaries.'), { statusCode: 409 });
    }
    if (primaryRow.dataset_id && secondaryRow.dataset_id && String(primaryRow.dataset_id) !== String(secondaryRow.dataset_id)) {
      throw Object.assign(new Error('Unified Memory identities cannot cross dataset boundaries.'), { statusCode: 409 });
    }

    if(primaryRow.kind==='entity'&&secondaryRow.kind==='entity'){
      const left=rowIdentity(primaryRow),right=rowIdentity(secondaryRow);
      // Manual merges may bring an unscoped source into an existing project;
      // conflicting nonempty scopes were rejected above.
      right.projectId=left.projectId;right.datasetId=left.datasetId;
      const conflict=entityIdentityConflict(left,right);
      if(conflict)throw Object.assign(new Error(conflict),{statusCode:409});
      const blocked=this.db.prepare(`WITH RECURSIVE members(root,id) AS (
        SELECT ?,? UNION SELECT ?,? UNION SELECT members.root,r.source_object_id
        FROM members JOIN intel_world_memory_object_redirects r ON r.target_object_id=members.id
      ) SELECT 1 FROM intel_world_memory_identity_exclusions e
        JOIN members l ON l.id=e.left_id JOIN members r ON r.id=e.right_id WHERE l.root!=r.root LIMIT 1`)
        .get(primaryRow.id,primaryRow.id,secondaryRow.id,secondaryRow.id);
      if(blocked)throw Object.assign(new Error('An explicit keep-separate decision blocks this merge.'),{statusCode:409});
    }
    // A merge moves ledger rows between the two records and their relations, so nothing may stay only on a row.
    for (const objectId of [String(primaryRow.id), String(secondaryRow.id)]) {
      this.keepStartingConfidenceInLedger('object', objectId);
      for (const relation of this.db.prepare('SELECT id FROM intel_world_memory_relations WHERE +deleted_at IS NULL AND starting_confidence IS NOT NULL AND (source_object_id = ? OR target_object_id = ?)').all(objectId, objectId) as Array<{ id: string }>) this.keepStartingConfidenceInLedger('relation', relation.id);
    }
    const beforeMerge=captureMergeSnapshot(this.db,[String(primaryRow.id),String(secondaryRow.id)]);

    const at = nowIso();
    const primaryMetadata = parseJson<Record<string, unknown>>(primaryRow.metadata_json, {});
    const secondaryMetadata = parseJson<Record<string, unknown>>(secondaryRow.metadata_json, {});
    const mergedObjectIds = Array.from(new Set([
      ...(Array.isArray(primaryMetadata.mergedObjectIds) ? primaryMetadata.mergedObjectIds.map(String) : []),
      ...(Array.isArray(secondaryMetadata.mergedObjectIds) ? secondaryMetadata.mergedObjectIds.map(String) : []),
      String(secondaryRow.id),
    ])).slice(0, 256);
    const aliases = Array.from(new Set([
      ...parseJson<string[]>(primaryRow.aliases_json, []), secondaryRow.display_label,
      ...parseJson<string[]>(secondaryRow.aliases_json, []),
    ].map(String).filter((value) => value && value !== primaryRow.display_label))).slice(0, 128);
    const primaryDescription = String(primaryRow.description || '').trim();
    const secondaryDescription = String(secondaryRow.description || '').trim();
    const description = input.description === 'primary' || !secondaryDescription || primaryDescription.includes(secondaryDescription)
      ? primaryDescription
      : [primaryDescription, secondaryDescription].filter(Boolean).join('\n\n');
    const primaryStatus = ['verified', 'rejected', 'unreviewed'].includes(String(primaryRow.review_status))
      ? String(primaryRow.review_status)
      : 'unreviewed';
    const secondaryStatus = String(secondaryRow.review_status);
    const reviewStatus = primaryStatus === 'verified' || secondaryStatus === 'verified' ? 'verified' : primaryStatus;
    const projectId = primaryRow.project_id || secondaryRow.project_id || null;
    const datasetId = primaryRow.dataset_id || secondaryRow.dataset_id || null;
    const mergeId = id('wmmerge');

    this.db.prepare(`
      UPDATE intel_world_memory_objects SET description = ?, aliases_json = ?, identifiers_json = ?, metadata_json = ?,
        project_id = ?, dataset_id = ?, sensitivity = ?, confidence = MAX(confidence, ?), review_status = ?,
        updated_at = ?, revision = revision + 1
      WHERE id = ?
    `).run(
      description.slice(0, 20_000),
      stringify(aliases),
      stringify({ ...parseJson<Record<string, string>>(primaryRow.identifiers_json, {}), ...parseJson<Record<string, string>>(secondaryRow.identifiers_json, {}) }),
      stringify({ ...this.mergeWorldMemoryJsonRecords(secondaryMetadata, primaryMetadata), mergedObjectIds }),
      projectId,
      datasetId,
      this.stricterWorldMemorySensitivity(primaryRow.sensitivity, secondaryRow.sensitivity),
      Number(secondaryRow.confidence || 0),
      reviewStatus,
      at,
      primaryRow.id,
    );

    const secondarySources = this.db.prepare(`
      SELECT * FROM intel_world_memory_object_sources WHERE object_id = ?
    `).all(secondaryRow.id) as any[];
    for (const sourceRow of secondarySources) {
      const existingSource = this.db.prepare(`
        SELECT * FROM intel_world_memory_object_sources
        WHERE object_id = ? AND source_id = ? AND role = ?
      `).get(primaryRow.id, sourceRow.source_id, sourceRow.role) as any;
      if (existingSource) {
        const localReferences = Array.from(new Set([
          ...parseJson<string[]>(existingSource.local_references_json, []),
          ...(existingSource.local_reference ? [String(existingSource.local_reference)] : []),
          ...parseJson<string[]>(sourceRow.local_references_json, []),
          ...(sourceRow.local_reference ? [String(sourceRow.local_reference)] : []),
        ].map((value) => value.trim()).filter(Boolean))).slice(0, 128);
        const provenance = this.mergeWorldMemoryJsonRecords(
          parseJson<Record<string, unknown>>(existingSource.provenance_json, {}),
          parseJson<Record<string, unknown>>(sourceRow.provenance_json, {}),
        );
        this.db.prepare(`
          UPDATE intel_world_memory_object_sources
          SET confidence = MAX(confidence, ?), extraction_method = ?, provenance_json = ?, updated_at = ?
              , local_reference = COALESCE(NULLIF(local_reference, ''), ?), local_references_json = ?
          WHERE object_id = ? AND source_id = ? AND role = ?
        `).run(
          Number(sourceRow.confidence || 0),
          String(existingSource.extraction_method || sourceRow.extraction_method || 'structured_projection'),
          stringify(provenance),
          at,
          localReferences[0] || null,
          stringify(localReferences),
          primaryRow.id,
          sourceRow.source_id,
          sourceRow.role,
        );
      } else {
        const localReferences = Array.from(new Set([
          ...parseJson<string[]>(sourceRow.local_references_json, []),
          ...(sourceRow.local_reference ? [String(sourceRow.local_reference)] : []),
        ].map((value) => value.trim()).filter(Boolean))).slice(0, 128);
        this.db.prepare(`
          INSERT INTO intel_world_memory_object_sources
            (object_id, source_id, role, confidence, extraction_method, provenance_json, local_reference, local_references_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          primaryRow.id,
          sourceRow.source_id,
          sourceRow.role,
          sourceRow.confidence,
          sourceRow.extraction_method,
          sourceRow.provenance_json,
          localReferences[0] || null,
          stringify(localReferences),
          sourceRow.created_at,
          at,
        );
      }
    }
    this.db.prepare('DELETE FROM intel_world_memory_object_sources WHERE object_id = ?').run(secondaryRow.id);

    const secondaryContributions = this.db.prepare(`
      SELECT * FROM intel_world_memory_confidence_contributions
      WHERE target_type = 'object' AND target_id = ?
    `).all(secondaryRow.id) as any[];
    for (const contribution of secondaryContributions) {
      const inserted = this.db.prepare(`
        INSERT OR IGNORE INTO intel_world_memory_confidence_contributions
          (id, target_type, target_id, source_id, dependency_group_id, contribution_type, direction, weight,
           extraction_score, identity_resolution_score, relationship_support_score, source_reliability_score,
           evidence_hash, metadata_json, is_active, created_at, updated_at)
        VALUES (?, 'object', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id('wmconf'),
        primaryRow.id,
        contribution.source_id,
        contribution.dependency_group_id,
        contribution.contribution_type,
        contribution.direction,
        contribution.weight,
        contribution.extraction_score,
        contribution.identity_resolution_score,
        contribution.relationship_support_score,
        contribution.source_reliability_score,
        contribution.evidence_hash,
        contribution.metadata_json,
        contribution.is_active,
        contribution.created_at,
        at,
      );
      if (!Number(inserted.changes || 0)) {
        const existingContribution = this.db.prepare(`
          SELECT * FROM intel_world_memory_confidence_contributions
          WHERE target_type = 'object' AND target_id = ? AND dependency_group_id = ?
            AND contribution_type = ? AND evidence_hash = ?
          LIMIT 1
        `).get(primaryRow.id, contribution.dependency_group_id, contribution.contribution_type, contribution.evidence_hash) as any;
        if (existingContribution) {
          this.db.prepare(`
            UPDATE intel_world_memory_confidence_contributions
            SET weight = MAX(weight, ?), extraction_score = MAX(extraction_score, ?),
              identity_resolution_score = MAX(identity_resolution_score, ?),
              relationship_support_score = MAX(relationship_support_score, ?),
              source_reliability_score = MAX(source_reliability_score, ?),
              is_active = MAX(is_active, ?), metadata_json = ?, updated_at = ?
            WHERE id = ?
          `).run(
            contribution.weight,
            contribution.extraction_score,
            contribution.identity_resolution_score,
            contribution.relationship_support_score,
            contribution.source_reliability_score,
            contribution.is_active,
            stringify(this.mergeWorldMemoryJsonRecords(
              parseJson<Record<string, unknown>>(existingContribution.metadata_json, {}),
              parseJson<Record<string, unknown>>(contribution.metadata_json, {}),
            )),
            at,
            existingContribution.id,
          );
        }
      }
    }
    this.db.prepare("DELETE FROM intel_world_memory_confidence_contributions WHERE target_type = 'object' AND target_id = ?").run(secondaryRow.id);
    this.recalculateWorldMemoryConfidence('object', primaryRow.id);

    const touching = this.db.prepare(`
      SELECT * FROM intel_world_memory_relations
      WHERE +deleted_at IS NULL AND (source_object_id = ? OR target_object_id = ?)
    `).all(secondaryRow.id, secondaryRow.id) as any[];
    const touchingRelationSources = new Map<string, any[]>();
    const touchingRelationContributions = new Map<string, any[]>();
    touching.forEach((row) => {
      touchingRelationSources.set(row.id, this.db.prepare('SELECT * FROM intel_world_memory_relation_sources WHERE relation_id = ?').all(row.id) as any[]);
      touchingRelationContributions.set(row.id,this.db.prepare("SELECT * FROM intel_world_memory_confidence_contributions WHERE target_type='relation' AND target_id=?").all(row.id) as any[]);
    });
    if (touching.length) {
      this.db.prepare(`
        DELETE FROM intel_world_memory_confidence_contributions
        WHERE target_type = 'relation' AND target_id IN (${touching.map(() => '?').join(',')})
      `).run(...touching.map((row) => row.id));
    }
    this.db.prepare('DELETE FROM intel_world_memory_relations WHERE +deleted_at IS NULL AND (source_object_id = ? OR target_object_id = ?)').run(secondaryRow.id, secondaryRow.id);
    let rewiredRelations = 0;
    let removedSelfRelations = 0;
    let deduplicatedRelations = 0;
    for (const row of touching) {
      const sourceObjectId = row.source_object_id === secondaryRow.id ? primaryRow.id : row.source_object_id;
      const targetObjectId = row.target_object_id === secondaryRow.id ? primaryRow.id : row.target_object_id;
      if (sourceObjectId === targetObjectId) {
        removedSelfRelations += 1;
        continue;
      }
      const rewired = this.upsertWorldMemoryRelation({
        id: row.id,
        relationKey: hierarchyKeyAfterRewire(row, sourceObjectId, targetObjectId),
        sourceObjectId,
        targetObjectId,
        relationType: row.relation_type,
        direction: row.direction,
        label: row.label,
        description: row.description,
        confidence: Number(row.confidence || 0),
        status: row.status,
        evidence: parseJson(row.evidence_json, []),
        originSourceId: row.origin_source_id,
        metadata: { ...parseJson(row.metadata_json, {}), mergedEndpointId: secondaryRow.id },
        createdAt: row.created_at,
      });
      if (rewired.id !== row.id) deduplicatedRelations += 1;
      carryHierarchyAfterRewire(this.db, row, rewired.id, sourceObjectId, targetObjectId);
      for (const sourceRow of touchingRelationSources.get(row.id) || []) {
        this.db.prepare(`
          INSERT INTO intel_world_memory_relation_sources
            (relation_id, source_id, confidence, evidence_json, provenance_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(relation_id, source_id) DO UPDATE SET confidence = MAX(confidence, excluded.confidence),
            evidence_json = excluded.evidence_json, provenance_json = excluded.provenance_json, updated_at = excluded.updated_at
        `).run(
          rewired.id, sourceRow.source_id, sourceRow.confidence, sourceRow.evidence_json,
          sourceRow.provenance_json, sourceRow.created_at, at,
        );
      }
      this.refreshWorldMemoryRelationEvidence(rewired.id);
      for(const contribution of touchingRelationContributions.get(row.id)||[]){
        const columns=Object.keys(contribution);
        const restored={...contribution,target_id:rewired.id,updated_at:at};
        this.db.prepare(`INSERT OR IGNORE INTO intel_world_memory_confidence_contributions(${columns.join(',')}) VALUES(${columns.map(()=>'?').join(',')})`)
          .run(...columns.map(column=>restored[column as keyof typeof restored]));
      }
      this.recalculateWorldMemoryConfidence('relation',rewired.id);
      rewiredRelations += 1;
    }

    // The redirect row references the merge audit row. Create the audit
    // envelope first; the enclosing transaction rolls both back together if
    // any provenance, relationship, or redirect invariant fails.
    this.db.prepare(`
      INSERT INTO intel_world_memory_object_merges
        (id, primary_object_id, secondary_object_id, actor, reason, report_json, created_at)
      VALUES (?, ?, ?, ?, ?, '{}', ?)
    `).run(
      mergeId,
      primaryRow.id,
      secondaryRow.id,
      String(input.actor || 'operator').slice(0, 120),
      String(input.reason || 'duplicate_resolution').slice(0, 500),
      at,
    );
    this.insertWorldMemoryObjectRedirect(secondaryRow, primaryRow, mergeId, at);
    this.db.prepare(`
      UPDATE intel_world_memory_objects
      SET deleted_at = ?, deleted_reason = ?, updated_at = ?, revision = revision + 1
      WHERE id = ?
    `).run(at, `merged_into:${primaryRow.id}`, at, secondaryRow.id);
    const report = {
      primaryObjectId: String(primaryRow.id),
      secondaryObjectId: String(secondaryRow.id),
      mergeId,
      correctionAvailable:true,
      rewiredRelations,
      removedSelfRelations,
      deduplicatedRelations,
      ...(input.candidateId ? { candidateId: input.candidateId } : {}),
    };
    this.db.prepare(`
      UPDATE intel_world_memory_object_merges SET report_json = ? WHERE id = ?
    `).run(stringify(report), mergeId);
    synchronizeEntityIdentity(this.db,String(primaryRow.id),beforeMerge.anchors
      .map(({scheme,value})=>({scheme,value})));
    synchronizeEntityIdentity(this.db,String(secondaryRow.id));
    this.db.prepare(`INSERT INTO intel_world_memory_merge_corrections(merge_id,before_json,after_json) VALUES(?,?,?)`)
      .run(mergeId,stringify(beforeMerge),stringify(captureMergeSnapshot(this.db,[String(primaryRow.id),String(secondaryRow.id)])));
    return {
      object: this.getWorldMemoryObject(String(primaryRow.id)),
      report,
    };
  }

  mergeWorldMemoryObjects(input: { primaryObjectId: string; secondaryObjectId: string; actor?: string; reason?: string }) {
    if (input.primaryObjectId === input.secondaryObjectId) throw Object.assign(new Error('Merge objects must be distinct.'), { statusCode: 400 });
    return this.db.transaction(() => this.mergeWorldMemoryObjectsInTransaction(input))();
  }

  keepWorldMemoryEntitiesSeparate(leftId:string,rightId:string,reason:string,actor='operator'){
    const left=this.getWorldMemoryObject(leftId),right=this.getWorldMemoryObject(rightId);
    if(!left||!right||left.id===right.id)throw Object.assign(new Error('Two distinct active objects are required.'),{statusCode:409});
    const pair=[left.id,right.id].sort();
    this.db.prepare(`INSERT INTO intel_world_memory_identity_exclusions(left_id,right_id,actor,reason,created_at)
      VALUES(?,?,?,?,?) ON CONFLICT(left_id,right_id) DO NOTHING`).run(...pair,actor.slice(0,120),reason.slice(0,1000),nowIso());
  }

  private reviewedSplitOwner(){return {db:this.db,revision:()=>this.getWorldMemoryGraphRevision(),recalculate:(objectId:string)=>{this.recalculateWorldMemoryConfidence('object',objectId);},keepSeparate:(left:string,right:string,reason:string)=>this.keepWorldMemoryEntitiesSeparate(left,right,reason)};}
  previewWorldMemorySplit(mergeId:string){return previewReviewedSplit(this.reviewedSplitOwner(),mergeId);}
  applyWorldMemorySplit(mergeId:string,input:ReviewedSplitInput){return applyReviewedSplit(this.reviewedSplitOwner(),mergeId,input);}

  reverseWorldMemoryMerge(mergeId:string,input:{actor?:string;reason:string}){
    return this.db.transaction(()=>{
      const correction=this.db.prepare('SELECT * FROM intel_world_memory_merge_corrections WHERE merge_id=?').get(mergeId) as any;
      if(!correction)throw Object.assign(new Error('No correction journal exists for this historical merge.'),{statusCode:409});
      if(correction.reversed_at){const audit=this.db.prepare('SELECT report_json FROM intel_world_memory_object_merges WHERE id=?').get(mergeId) as any;if(parseJson<Record<string,unknown>>(audit?.report_json,{}).splitDecision)throw Object.assign(new Error('This merge was selectively split; its later contributions were retained.'),{statusCode:409});return {mergeId,reversed:true,idempotent:true};}
      const before=parseJson<MergeSnapshot>(correction.before_json,{} as MergeSnapshot),after=parseJson<MergeSnapshot>(correction.after_json,{} as MergeSnapshot);
      checkEditorOwnership(this.db,before.objects.map(row=>String(row.id)));
      const current=withoutLaterLineage(captureMergeSnapshot(this.db,before.objects.map(row=>String(row.id))),after);
      if(stringify(current)!==stringify(after))throw Object.assign(new Error('Evidence changed after this merge. Automatic reversal would overwrite later work; use a reviewed split.'),{statusCode:409});
      restoreMergeSnapshot(this.db,before,after);
      this.db.prepare('UPDATE intel_world_memory_merge_corrections SET reversed_at=?,actor=?,reason=? WHERE merge_id=?').run(nowIso(),input.actor||'operator',input.reason.slice(0,1000),mergeId);
      const audit=this.db.prepare('SELECT report_json FROM intel_world_memory_object_merges WHERE id=?').get(mergeId) as any;
      const candidateId=parseJson<Record<string,unknown>>(audit.report_json,{}).candidateId;
      if(candidateId)this.db.prepare("UPDATE intel_world_memory_identity_candidates SET status='review',updated_at=? WHERE id=?").run(nowIso(),candidateId);
      this.keepWorldMemoryEntitiesSeparate(String(before.objects[0].id),String(before.objects[1].id),input.reason,input.actor);
      return {mergeId,reversed:true,idempotent:false};
    })();
  }

  /** F-095 backfill: before one record per publication, every promoted revision got
   * its own Memory record. Per article, the head record (highest revision, or the
   * article record if one exists) keeps its object ID and takes the article key; the
   * others merge into it through the audited, reversible merge owner, leaving
   * redirects for every citation. Rejected or quarantined members are left for
   * review rather than merged. A dry run writes nothing. */
  hasArticleRecordsToConsolidate(after = 0) {
    return Boolean(this.db.prepare(`SELECT 1 FROM intel_world_memory_objects NOT INDEXED
      WHERE rowid>? AND kind='evidence' AND deleted_at IS NULL AND json_extract(metadata_json,'$.upstreamId') LIKE 'canonical-news-revision:%' LIMIT 1`).get(after));
  }

  /** Set where a read worker exists, so the boot check does not scan on the main thread. */
  articleRecordsReader: (after: number) => Promise<boolean> = async (after) => this.hasArticleRecordsToConsolidate(after);
  /** Each start read the metadata of every record for a shape that nothing writes now. The highest record that was checked
   * is remembered, so a start reads the records added since (22 Dec 2026). */
  async articleRecordsPending(): Promise<boolean> {
    const last = this.objectsHighWatermark(), through = Number(this.maintenanceMarker('articleRecordsCheckedThrough') || 0);
    const pending = through < last && await this.articleRecordsReader(through);
    if (!pending && through < last) this.setMaintenanceMarker('articleRecordsCheckedThrough', String(last));
    return pending;
  }

  consolidateCanonicalNewsArticleRecords(input: { dryRun?: boolean; afterArticleId?: string; limit?: number; actor?: string } = {}) {
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 500));
    const actor = String(input.actor || 'migration:canonical-news-article-records-v1').slice(0, 120);
    const articleIds = (this.db.prepare(`SELECT DISTINCT json_extract(metadata_json,'$.canonicalArticleId') article_id FROM intel_world_memory_objects
      WHERE kind='evidence' AND deleted_at IS NULL AND json_extract(metadata_json,'$.upstreamId') LIKE 'canonical-news-revision:%'
        AND json_extract(metadata_json,'$.canonicalArticleId')>? ORDER BY 1 LIMIT ?`).all(input.afterArticleId || '', limit) as Array<{ article_id: string }>).map((row) => String(row.article_id));
    const articles: Array<{ articleId: string; primaryObjectId?: string; rekeyed?: { from: string; to: string }; merged: Array<{ objectId: string; mergeId?: string }>; skipped?: string }> = [];
    for (const articleId of articleIds) {
      const key = canonicalNewsArticleObjectKey(articleId);
      const members = this.db.prepare(`SELECT o.id,o.canonical_key,o.review_status,o.quarantine_status,r.revision_number FROM intel_world_memory_objects o
        LEFT JOIN intel_news_article_revisions r ON r.id=json_extract(o.metadata_json,'$.canonicalRevisionId')
        WHERE o.kind='evidence' AND o.deleted_at IS NULL AND json_extract(o.metadata_json,'$.canonicalArticleId')=?
          AND (json_extract(o.metadata_json,'$.upstreamId') LIKE 'canonical-news-revision:%' OR o.canonical_key=?)
        ORDER BY o.canonical_key=? DESC,coalesce(r.revision_number,0) DESC,o.created_at DESC,o.id`).all(articleId, key, key) as any[];
      const report: (typeof articles)[number] = { articleId, merged: [] };
      articles.push(report);
      if (members.some((row) => row.review_status === 'rejected' || (row.quarantine_status || 'clear') !== 'clear')) { report.skipped = 'withdrawn_member_needs_review'; continue; }
      const [primary, ...others] = members;
      report.primaryObjectId = String(primary.id);
      if (primary.canonical_key !== key) {
        const withdrawn = this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key=?').get(key) as { id: string } | undefined;
        if (withdrawn) { report.skipped = 'article_record_withdrawn'; continue; }
        report.rekeyed = { from: String(primary.canonical_key), to: key };
      }
      report.merged = others.map((row) => ({ objectId: String(row.id) }));
      if (input.dryRun) continue;
      try {
        this.db.transaction(() => {
          const at = nowIso();
          if (report.rekeyed) {
            this.db.prepare(`UPDATE intel_world_memory_objects SET canonical_key=?,metadata_json=json_set(metadata_json,'$.upstreamId',?,'$.canonicalRevisionNumber',?,'$.legacyCanonicalKey',?),updated_at=?,revision=revision+1 WHERE id=?`)
              .run(key, 'canonical-news-article:' + articleId, Number(primary.revision_number || 0) || null, report.rekeyed.from, at, primary.id);
            this.db.prepare('UPDATE intel_world_memory_object_redirects SET target_canonical_key=?,updated_at=? WHERE target_object_id=?').run(key, at, primary.id);
          }
          for (const merged of report.merged) {
            merged.mergeId = (this.mergeWorldMemoryObjectsInTransaction({ primaryObjectId: String(primary.id), secondaryObjectId: merged.objectId, actor, description: 'primary',
              reason: 'Same publication: a per-revision record merged into the article record (F-095).' }).report as { mergeId?: string }).mergeId;
          }
        })();
      } catch (error) {
        report.skipped = 'merge_failed: ' + String(error instanceof Error ? error.message : error).slice(0, 300);
        report.merged = report.merged.map(({ objectId }) => ({ objectId }));
      }
    }
    const summary = { dryRun: Boolean(input.dryRun), articles: articles.length, consolidated: articles.filter((row) => !row.skipped && (row.rekeyed || row.merged.length)).length,
      mergedRecords: articles.reduce((total, row) => total + (row.skipped ? 0 : row.merged.length), 0), skipped: articles.filter((row) => row.skipped).length,
      nextAfterArticleId: articleIds.length === limit ? articleIds[articleIds.length - 1] : null, articleReports: articles };
    if (!input.dryRun && articles.length) {
      const fingerprint = sha256(stringify(articles));
      this.db.prepare(`INSERT OR IGNORE INTO intel_world_memory_migrations (id, migration_key, fingerprint, status, report_json, created_at, completed_at) VALUES (?, 'canonical_news_article_records_v1', ?, 'completed', ?, ?, ?)`)
        .run('wmmig_' + fingerprint.slice(0, 20), fingerprint, stringify(summary), nowIso(), nowIso());
    }
    return summary;
  }

  migrateLegacyEntityStore(input: { entities?: any[]; connections?: any[]; fingerprint?: string }): LegacyEntityMigrationReport {
    const entities = Array.isArray(input.entities) ? input.entities : [];
    const connections = Array.isArray(input.connections) ? input.connections : [];
    const fingerprint = input.fingerprint || sha256(stringify({ entities, connections }));
    const migrationKey = 'legacy_entity_store_v2';
    const previous = this.db.prepare('SELECT report_json FROM intel_world_memory_migrations WHERE migration_key = ? AND fingerprint = ? AND status = \'completed\'').get(migrationKey, fingerprint) as any;
    if (previous) return parseJson<LegacyEntityMigrationReport>(previous.report_json, {} as LegacyEntityMigrationReport);
    const runId = `wmmig_${sha256(`${migrationKey}:${fingerprint}`).slice(0, 20)}`;
    const at = nowIso();
    let createdObjects = 0;
    let matchedObjects = 0;
    let createdRelations = 0;
    let matchedRelations = 0;
    const orphanRelationIds: string[] = [];
    const idMap = new Map<string, string>();
    const transaction = this.db.transaction(() => {
      for (const entity of entities) {
        const legacyId = String(entity?.id || '').trim();
        const label = String(entity?.name || '').trim();
        if (!legacyId || !label) continue;
        const kind: WorldMemoryObjectKind = ['event', 'location'].includes(entity.type) ? entity.type : 'entity';
        const metadata = entity.metadata && typeof entity.metadata === 'object' ? entity.metadata : {};
        const publishedAt = String(metadata.publishedAt || metadata.pubDate || '');
        const publishedDay = /^\d{4}-\d{2}-\d{2}/.exec(publishedAt)?.[0] || '';
        const storedCanonicalKey = typeof metadata.canonicalKey === 'string' ? metadata.canonicalKey.trim() : '';
        const canonicalKey = storedCanonicalKey && !/^(workspace-object|legacy:entity):/i.test(storedCanonicalKey)
          ? storedCanonicalKey
          : kind === 'event'
            ? canonicalWorldMemoryObjectKey({
                kind,
                label,
                coverageClusterId: typeof metadata.coverageClusterId === 'string' ? metadata.coverageClusterId : null,
                externalId: typeof metadata.url === 'string' ? metadata.url : typeof metadata.sourceUrl === 'string' ? metadata.sourceUrl : null,
                upstreamId: typeof metadata.canonicalEventKey === 'string' ? metadata.canonicalEventKey : null,
                context: publishedDay,
              })
            : `legacy:entity:${legacyId.toLowerCase()}`;
        const canonicalExisting = this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key = ?').get(canonicalKey) as any;
        const legacyExisting = this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE id = ?').get(legacyId) as any;
        const existed = Boolean(canonicalExisting || legacyExisting);
        const object = this.upsertWorldMemoryObject({
          id: canonicalExisting?.id || legacyId,
          canonicalKey,
          kind,
          subtype: String(entity.type || 'other'),
          displayLabel: label,
          description: String(entity.description || ''),
          aliases: Array.isArray(entity.aliases) ? entity.aliases.map(String) : [],
          metadata: { ...(entity.metadata || {}), legacyEntityId: legacyId, sourceApp: entity.source || 'entity-database' },
          confidence: Number(entity.metadata?.confidence ?? 0.75),
          reviewStatus: 'verified',
          createdAt: entity.createdAt ? new Date(Number(entity.createdAt)).toISOString() : at,
        });
        if (legacyExisting?.id && legacyExisting.id !== object.id) {
          this.mergeWorldMemoryObjects({
            primaryObjectId: object.id,
            secondaryObjectId: legacyExisting.id,
            actor: 'system:migration',
            reason: 'legacy_entity_store_v2_canonical_identity',
          });
        }
        idMap.set(legacyId, object.id);
        if (existed) matchedObjects += 1; else createdObjects += 1;
      }
      for (const connection of connections) {
        const legacyId = String(connection?.id || '').trim();
        const sourceObjectId = idMap.get(String(connection?.source || ''));
        const targetObjectId = idMap.get(String(connection?.target || ''));
        if (!legacyId || !sourceObjectId || !targetObjectId) { if (legacyId) orphanRelationIds.push(legacyId); continue; }
        const relationType = String(connection.label || 'linked_to').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'linked_to';
        const relationKey = canonicalWorldMemoryRelationKey({ sourceObjectId, targetObjectId, relationType, direction: 'directed' });
        const existed = Boolean(this.db.prepare('SELECT id FROM intel_world_memory_relations WHERE relation_key = ?').get(relationKey));
        this.upsertWorldMemoryRelation({
          id: legacyId,
          relationKey,
          sourceObjectId,
          targetObjectId,
          relationType,
          direction: 'directed',
          label: String(connection.label || 'linked to'),
          description: String(connection.evidence || ''),
          confidence: Number(connection.confidence ?? connection.strength ?? 0.6),
          status: connection.status || 'draft',
          evidence: connection.evidence ? [{ text: String(connection.evidence), legacyConnectionId: legacyId }] : [],
          metadata: { legacyConnectionId: legacyId },
          createdAt: connection.createdAt ? new Date(Number(connection.createdAt)).toISOString() : at,
        });
        if (existed) matchedRelations += 1; else createdRelations += 1;
      }
      const report: LegacyEntityMigrationReport = {
        runId, fingerprint, entityCount: entities.length, relationCount: connections.length,
        createdObjects, matchedObjects, createdRelations, matchedRelations, orphanRelationIds, completedAt: at,
      };
      this.db.prepare(`
        INSERT INTO intel_world_memory_migrations (id, migration_key, fingerprint, status, report_json, created_at, completed_at)
        VALUES (?, ?, ?, 'completed', ?, ?, ?)
        ON CONFLICT(migration_key, fingerprint) DO UPDATE SET status = 'completed', report_json = excluded.report_json, completed_at = excluded.completed_at
      `).run(runId, migrationKey, fingerprint, stringify(report), at, at);
      return report;
    });
    return transaction();
  }

  listWorldMemoryAnalyses(input: { workspaceId: string; scope: string; view: string; limit?: number }) {
    const rows = this.db.prepare(`SELECT * FROM intel_world_memory_analyses WHERE workspace_id = ? AND scope = ? AND view = ? ORDER BY updated_at DESC LIMIT ?`)
      .all(input.workspaceId, input.scope, input.view, Math.max(1, Math.min(Number(input.limit || 25), 100))) as any[];
    return rows.map((row) => this.worldAnalysisFromRow(row));
  }

  saveWorldMemoryAnalysis(input: Partial<WorldMemoryAnalysisArtifact> & Pick<WorldMemoryAnalysisArtifact, 'workspaceId' | 'scope' | 'view' | 'graphFingerprint' | 'status'>) {
    const at = nowIso();
    const analysisId = input.id || id('wmanalysis');
    const existing = this.db.prepare('SELECT * FROM intel_world_memory_analyses WHERE id = ?').get(analysisId) as any;
    const structuredReport = input.structuredReport === undefined
      ? (existing?.structured_report_json ? parseJson<NeuralAnalysisReportV2 | null>(existing.structured_report_json, null) : null)
      : input.structuredReport;
    if (structuredReport) {
      if (structuredReport.schemaVersion !== 2 || structuredReport.graphFingerprint !== input.graphFingerprint) {
        throw Object.assign(new Error('Structured analysis report does not match the analysis graph fingerprint.'), { statusCode: 400 });
      }
      const referenceAliases = new Set(structuredReport.references.map((reference) => reference.alias));
      for (const claim of structuredReport.claims) {
        if (!claim.text.trim() || !['observed', 'inference', 'hypothesis', 'limitation'].includes(claim.classification)) {
          throw Object.assign(new Error('Structured analysis claim is invalid.'), { statusCode: 400 });
        }
        for (const alias of claim.references) {
          if (!referenceAliases.has(alias)) throw Object.assign(new Error(`Structured analysis claim references unknown alias ${alias}.`), { statusCode: 400 });
        }
      }
      for (const proposal of structuredReport.proposedRelations) {
        if (!referenceAliases.has(proposal.sourceAlias) || !referenceAliases.has(proposal.targetAlias)) {
          throw Object.assign(new Error('Structured analysis proposal references an unknown alias.'), { statusCode: 400 });
        }
      }
    }
    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO intel_world_memory_analyses
        (id, workspace_id, scope, view, objective, graph_revision, graph_fingerprint, provider, model, status,
         summary_markdown, visible_reasoning_summary, structured_report_json, metrics_json, error_json, supersedes_id,
         created_at, updated_at, completed_at, stale_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET objective = excluded.objective, graph_revision = excluded.graph_revision,
          graph_fingerprint = excluded.graph_fingerprint, provider = excluded.provider, model = excluded.model,
          status = excluded.status, summary_markdown = excluded.summary_markdown,
          visible_reasoning_summary = excluded.visible_reasoning_summary,
          structured_report_json = excluded.structured_report_json, metrics_json = excluded.metrics_json,
          error_json = excluded.error_json, supersedes_id = excluded.supersedes_id,
          updated_at = excluded.updated_at, completed_at = excluded.completed_at, stale_at = excluded.stale_at
      `).run(
        analysisId, input.workspaceId, input.scope, input.view, input.objective || existing?.objective || '',
        Number(input.graphRevision ?? existing?.graph_revision ?? this.getWorldMemoryGraphRevision()), input.graphFingerprint,
        input.provider || existing?.provider || '', input.model || existing?.model || '', input.status,
        input.summaryMarkdown ?? existing?.summary_markdown ?? '', input.visibleReasoningSummary ?? existing?.visible_reasoning_summary ?? '',
        stringify(structuredReport), stringify(input.metrics || (existing ? parseJson(existing.metrics_json, {}) : {})),
        input.error ? stringify(input.error) : null, input.supersedesId || existing?.supersedes_id || null,
        existing?.created_at || input.createdAt || at, at,
        input.completedAt || (input.status !== 'running' ? at : null), input.staleAt || null,
      );
      if (input.structuredReport !== undefined) {
        this.db.prepare('DELETE FROM intel_world_memory_analysis_references WHERE analysis_id = ?').run(analysisId);
        this.db.prepare('DELETE FROM intel_world_memory_analysis_claims WHERE analysis_id = ?').run(analysisId);
        if (structuredReport) {
          const referenceByAlias = new Map(structuredReport.references.map((reference) => [reference.alias, reference]));
          structuredReport.claims.forEach((claim, claimIndex) => {
            const claimId = `${analysisId}:claim:${claim.id || claimIndex + 1}`;
            this.db.prepare(`
              INSERT INTO intel_world_memory_analysis_claims
                (id, analysis_id, classification, claim_text, confidence, sort_index, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(claimId, analysisId, claim.classification, claim.text, Math.max(0, Math.min(1, Number(claim.confidence))), claimIndex, at);
            claim.references.forEach((alias, referenceIndex) => {
              const reference = referenceByAlias.get(alias)!;
              this.db.prepare(`
                INSERT INTO intel_world_memory_analysis_references
                  (id, analysis_id, claim_id, alias, reference_kind, reference_id, label, sort_index, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(`${claimId}:ref:${alias}`, analysisId, claimId, alias, reference.kind, reference.canonicalId, reference.label, referenceIndex, at);
            });
          });
          const claimedAliases = new Set(structuredReport.claims.flatMap((claim) => claim.references));
          structuredReport.references.filter((reference) => !claimedAliases.has(reference.alias)).forEach((reference, index) => {
            this.db.prepare(`
              INSERT INTO intel_world_memory_analysis_references
                (id, analysis_id, claim_id, alias, reference_kind, reference_id, label, sort_index, created_at)
              VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)
            `).run(`${analysisId}:report-ref:${reference.alias}`, analysisId, reference.alias, reference.kind, reference.canonicalId, reference.label, index, at);
          });
        }
      }
      return this.worldAnalysisFromRow(this.db.prepare('SELECT * FROM intel_world_memory_analyses WHERE id = ?').get(analysisId));
    });
    return transaction();
  }

  private deleteWorldVectorsForSource(sourceId: string) {
    const rows = this.db.prepare('SELECT vector_rowid FROM intel_world_memory_vector_map WHERE source_id = ?').all(sourceId) as any[];
    for (const row of rows) {
      if (row.vector_rowid != null && this.worldMemoryVectorStatus.sqliteVecAvailable) {
        try { this.db.prepare('DELETE FROM intel_world_memory_vec_chunks WHERE rowid = ?').run(Number(row.vector_rowid)); } catch { /* ignore stale vector rows */ }
      }
    }
    this.db.prepare('DELETE FROM intel_world_memory_vector_map WHERE source_id = ?').run(sourceId);
  }

  listWorldMemorySources(input: WorldMemorySourceListInput = {}) {
    return readWorldMemorySources({db:this.db,sourceFromRow:row=>this.worldSourceFromRow(row)},input);
  }

  /** Live parent policies of canonical records a derived record cites (F-043/F-076):
   * each record's own sensitivity plus every live linked source's policy envelope.
   * A withdrawn record or source is reported, never silently skipped. */
  parentRecordPolicies(objectIds: string[], options?:{completeSourceBudget?:number; liveSourceBudget?:number; cloudAudience?:MemoryModelAudience; observeInputs?:boolean}) {
    if(objectIds.length>200)throw Object.assign(Error('Choose up to 200 parent records at a time.'),{statusCode:422});
    return objectIds.map((objectId) => {
      const refused: {objectId:string; live:false; sources?:never; revision?:never; sensitivity?:never} = {objectId,live:false};
      const object = this.getWorldMemoryObjectIdentity(objectId);
      if (!object || object.reviewStatus === 'rejected' || object.quarantineStatus !== 'clear') return refused;
      // A checked reference needs the *whole* receipt set. Probe the two
      // indexed membership lists with UNION ALL and bound the rows before
      // materialising or deduplicating. Never equate an incomplete scan with
      // a source-free record.
      const budget=options?.completeSourceBudget ?? (options?.cloudAudience ? 2000 : undefined);
      const liveBudget=options?.liveSourceBudget;
      if(budget!=null||liveBudget!=null){
        const rows=this.db.prepare(`SELECT COUNT(DISTINCT source_id) n, COUNT(*) scanned FROM
          (${objectSourceIdsSql('?',true)} LIMIT 4001)`).get(object.id,object.id) as {n:number;scanned:number};
        if(rows.scanned>4000||budget!=null&&(rows.n>2000||rows.n>budget))
          throw Object.assign(Error('Too many source receipts to verify together. Narrow this selection.'),{statusCode:422});
        // A bounded live-policy read still permits other surviving support.
        // Complete membership reads retain their stricter refusal semantics.
        if(budget!=null&&rows.n){
          const denied=this.db.prepare(`SELECT 1 FROM (${objectSourceIdsSql('?',true)}) owned
            LEFT JOIN intel_world_memory_sources s ON s.id=owned.source_id
            WHERE ${options?.cloudAudience ? unavailableModelSource('s','cloud',options.cloudAudience)
              : "s.id IS NULL OR s.deleted_at IS NOT NULL OR s.quarantine_status IS NOT 'clear'"} LIMIT 1`).get(object.id,object.id);
          if(denied)return refused;
        }else if(budget!=null&&rows.scanned)return refused;
      }
      const sources = this.db.prepare(`WITH owned(source_id) AS MATERIALIZED (${objectSourceIdsSql('?')})
        SELECT s.id,s.sensitivity,s.content_hash,${strictDeskSourceSql('s')} desk_scope,
        ${options?.observeInputs ? "CASE WHEN COALESCE(json_type(s.metadata_json,'$.parentRecords'),'array')<>'array' THEN -1 ELSE json_array_length(s.metadata_json,'$.parentRecords') END" : '0'} AS inputs,json_extract(s.metadata_json,'$.policyEnvelope') policy,
        json_extract(s.metadata_json,'$.worldMemoryDelivery.policyRevision') policy_revision,
        json_extract(s.metadata_json,'$.worldMemoryDelivery.generation') generation
        FROM owned CROSS JOIN intel_world_memory_sources s ON s.id=owned.source_id
        WHERE s.deleted_at IS NULL AND COALESCE(s.quarantine_status,'clear')='clear' LIMIT ?`).all(object.id,object.id,Math.min(2000,liveBudget??2000)+1) as Array<{ id: string; sensitivity: string; content_hash: string; policy: string | null; policy_revision: string | null; generation: number | null; desk_scope: number; inputs: number }>;
      if(sources.length>2000)throw Object.assign(Error('A parent has more than 2,000 source receipts. Narrow this derived record; no source policy was omitted.'),{statusCode:422});
      if(liveBudget!=null&&sources.length>liveBudget)throw Object.assign(Error('This selection exceeds 2,000 live source receipts. Select fewer records or use the exact edition in its owning feature.'),{statusCode:422});
      let inputReceipt:string|undefined, deskInput=false;
      if(options?.observeInputs && sources.some(source=>source.inputs)){
        const inputs=this.db.prepare(researchInputsSql()).all(JSON.stringify(sources.map(source=>source.id)));
        if(inputs.length>2001 || inputs.some(row=>row.invalid || !row.attached))return refused;
        deskInput=inputs.some(source=>source.desk===1);
        inputReceipt=sha256(inputs);
      }
      const evidence:{inputReceipt?:string;deskInput?:boolean}=inputReceipt?{inputReceipt,deskInput}:{};
      return { objectId: object.id, live: true as const, revision: object.revision, sensitivity: object.sensitivity, ...evidence,
        sources: sources.map((row) => ({ sourceId: row.id, ...(row.desk_scope?{deskScope:true}:{}), version: row.content_hash, sensitivity: row.sensitivity, policy: parseJson<Record<string, unknown>>(row.policy, {}), policyRevision: row.policy_revision, generation: row.generation })) };
    });
  }

  /** Source-only parents (e.g. saved connector evidence) for a derived record's policy meet. */
  parentSourcePolicies(sourceIds: string[]) {
    // Evidence packs admit up to 2,000 members. Preserve request order,
    // duplicates and negative lookups, never a permissive partial result.
    if(sourceIds.length>2000)throw Object.assign(Error('Choose up to 2,000 source receipts at a time.'),{statusCode:422});
    if(!sourceIds.length)return [];
    const rows=this.db.prepare(`SELECT s.id,s.sensitivity,s.content_hash,${strictDeskSourceSql('s')} desk_scope,
      json_extract(s.metadata_json,'$.policyEnvelope') policy
      FROM json_each(?) wanted CROSS JOIN intel_world_memory_sources s ON s.id=wanted.value
      WHERE s.deleted_at IS NULL AND COALESCE(s.quarantine_status,'clear')='clear'`)
      .all(JSON.stringify([...new Set(sourceIds)])) as Array<{id:string;sensitivity:string;content_hash:string;policy:string|null;desk_scope:number}>;
    const found=new Map(rows.map(row=>[row.id,row]));
    return sourceIds.map(sourceId=>{
      const row=found.get(sourceId);
      return row ? { sourceId: row.id, ...(row.desk_scope?{deskScope:true}:{}), live: true as const, version: row.content_hash, sensitivity: row.sensitivity, policy: parseJson<Record<string, unknown>>(row.policy, {}) }
        : { sourceId, live: false as const };
    });
  }

  readerAnalysisSources(input: Parameters<typeof readerAnalysisSources>[2] = {}) { return readerAnalysisSources(this.db, this, input); }
  /** The live canonical source of a saved original with exactly these bytes, or null.
   * Research that used an attached file is retained only under this source's policy. */
  liveSavedOriginalSourceId(sha256: string): string | null {
    if (!/^[a-f0-9]{64}$/.test(sha256) || !this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_originals'").get()) return null;
    const original = this.db.prepare("SELECT id FROM workspace_originals WHERE sha256=? AND json_extract(metadata,'$.trashedAt') IS NULL AND json_extract(metadata,'$.role') IS NULL AND json_extract(metadata,'$.mapParent') IS NULL").get(sha256) as { id: string } | undefined;
    if (!original) return null;
    const live = "deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear'";
    const ownerId='wm_original:'+original.id;
    const reference = this.db.prepare(`SELECT id FROM intel_world_memory_sources WHERE id=? AND ${live}
      AND source_app='files' AND source_kind='app_data' AND scope_key=? AND project_id IS NULL AND dataset_id IS NULL
      AND json_extract(metadata_json,'$.originalId')=? AND json_extract(metadata_json,'$.sha256')=?`)
      .get(ownerId,'retained-original:'+original.id,original.id,sha256) as { id: string } | undefined;
    if (reference) return reference.id;
    // A different record may also attach the file. It cannot substitute its
    // policy when the independent authority is unavailable or withdrawn.
    if (this.db.prepare(`SELECT 1 FROM intel_world_memory_sources WHERE id=?
      UNION ALL SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id=?
      UNION ALL SELECT 1 FROM intel_world_memory_tombstones WHERE former_source_id=? LIMIT 1`)
      .get(ownerId,ownerId,ownerId)) return null;
    // A saved file record that names this original (rare path: one scan per attached file).
    const saved = this.db.prepare(`SELECT id FROM intel_world_memory_sources WHERE (json_extract(metadata_json,'$.originalId')=? OR EXISTS(SELECT 1 FROM json_each(metadata_json,'$.originalIds') attached WHERE attached.value=?)) AND ${live} ORDER BY created_at LIMIT 1`).get(original.id, original.id) as { id: string } | undefined;
    return saved?.id || null;
  }
  /** Rewrites only how a record reads (description and presentation metadata) as a new
   * revision. Identity, kind, sources, relations and evidence are unchanged. */
  revisePresentation(objectId: string, input: { description: string; metadata?: Record<string, unknown> }) {
    const row = this.db.prepare('SELECT metadata_json FROM intel_world_memory_objects WHERE id = ? AND deleted_at IS NULL').get(objectId) as { metadata_json: string } | undefined;
    if (!row) return false;
    const metadata = { ...parseJson<Record<string, unknown>>(row.metadata_json, {}), ...(input.metadata || {}) };
    this.db.prepare('UPDATE intel_world_memory_objects SET description = ?, metadata_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(String(input.description).slice(0, 19000), stringify(metadata), nowIso(), objectId);
    return true;
  }
  /** Market records still carrying the old presentation (raw JSON or boilerplate). Both market queries read through the library subtype index. Without it, SQLite walked every live record by
   * deleted_at (8-42 s on a cold 4.3 GB profile, on the main thread, on each Unified Files open after new records
   * arrived; nov23f native check, 23 Nov). The index key equals subtype for these lowercase types, so rows are unchanged. */
  listMarketPresentationRepairs(limit = 60) {
    return this.db.prepare(`SELECT id, subtype, display_label, metadata_json FROM intel_world_memory_objects INDEXED BY idx_memory_library_subtype
      WHERE ${librarySubtypeSql()} IN ('market_workspace_snapshot','market_instrument') AND deleted_at IS NULL AND (
      (subtype='market_workspace_snapshot' AND (description LIKE '%"basis":%' OR description LIKE '%"data": {%' OR description LIKE '%retained_provider_response%'))
      OR (subtype='market_instrument' AND json_extract(metadata_json,'$.listing') IS NULL AND json_extract(metadata_json,'$.sourceApp')='stock-desk'))
      ORDER BY updated_at DESC LIMIT ?`).all(Math.max(1, Math.min(500, limit))) as Array<{ id: string; subtype: string; display_label: string; metadata_json: string }>;
  }
  /** Read-only data health checks over canonical Memory. */
  readMemoryHealth() { return readMemoryHealth(this.db); }
  /** Record type contracts, coverage, the attention list and record dossiers (22 Nov 2026): reads over canonical
   * records; the only writes are operator actions and the review status of model output the operator confirms. */
  private recordOwner(): DossierOwner & AttentionOwner & { reviewObject(object: WorldMemoryObject, status: 'verified' | 'rejected'): void } {
    const readObjects = (ids: string[]) => ids.length ? this.listWorldMemoryObjects({ objectIds: ids.slice(0, 400), limit: Math.min(400, ids.length), includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog' }).objects : [];
    return {
      db: this.db, readMemoryHealth: () => this.readMemoryHealth(), marker: () => this.recordMarker(), operational: () => this.operationalCounts().read(Date.now(), this.recordMarker()), readAnalysisChain: (bundleId: string) => this.readAnalysisChain(bundleId) as never,
      completeTask: (id: string) => { const task = workspaceStore.getTask(id); if (!task) throw Object.assign(Error('Task not found.'), { statusCode: 404 }); workspaceStore.upsertTask({ ...task, status: 'done' }); },
      readObject: (id: string) => readObjects([id])[0] || null, readObjects, openIdentityPairs: () => this.openIdentityPairs().length,
      reviewObject: (object: WorldMemoryObject, status: 'verified' | 'rejected') => { this.upsertWorldMemoryObject({ ...object, reviewStatus: status, metadata: { ...object.metadata, reviewRequired: false, reviewedAt: nowIso(), reviewedBy: 'operator' } }); },
    };
  }
  /** Cheap change marker: the graph revision (record and link revisions), the newest source, and open review and task
   * queues. Every write that can change an attention item changes one of these. */
  private recordMarker() {
    const tasks = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_tasks'").get() ? "(SELECT count(*)||':'||COALESCE(max(updated_at),'') FROM workspace_tasks)" : "''";
    const news = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_news_memory_projections'").get() ? "(SELECT count(*) FROM intel_news_memory_projections WHERE status IN ('pending','failed'))" : "''";
    const links = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_world_memory_relation_candidates'").get() ? "(SELECT count(*) FROM intel_world_memory_relation_candidates WHERE status='review')" : "''";
    // Every term is an index or cache read: a withdrawal changes the graph revision (record revisions), so counting
    // withdrawn sources (a full scan of the largest table, measured natively on 23 Nov) is not needed.
    return JSON.stringify(this.db.prepare(`SELECT (SELECT value FROM intel_world_memory_graph_revision_cache WHERE id=1) g,(SELECT max(rowid) FROM intel_world_memory_sources) s,
      (SELECT max(rowid) FROM intel_world_memory_objects) o,${tasks} t,${news} n,${links} l`).get());
  }
  private operationalCountsCache: OperationalCountsCache | null = null;
  /** Coverage and health counts: added up from what is kept of each record, brought up to date by the changed ones. */
  private recordCheckReader: RecordCheckReader | null = null;
  /** A background reader offers the count's reads (worldMemoryReadService.ts); without one they run here in short steps. */
  countInBackground(reader: RecordCheckReader | null) { this.recordCheckReader = reader; }
  private operationalCounts() { return this.operationalCountsCache ??= new OperationalCountsCache(this.db, () => this.recordCheckReader); }
  /** New records per day for 30 days: the kept count with the records written since. */
  readRecentRecords() { const read = this.readOperationalCounts(), recent = read.counts && recentNow(this.db, read.counts); return recent ? { ...recent, records: read.counts!.records, countedAt: read.counts!.countedAt, counting: read.counting } : { checking: true as const, counting: read.counting, ...(read.error ? { error: read.error } : {}) }; }
  /** Reads the pages of `readRecentRecords`, for the background reader's connection. */
  readRecentRecordPages() { try { this.recordMarker(); } catch { /* the list's own read reports it */ } const counts = keptCounts(this.db); if (counts) recentNow(this.db, counts); return 0; }
  /** What grew most in the last day (attention/recentGrowth.ts). */
  readGrowthStep(step: GrowthStep) { return readGrowth(this.db, step); }
  readOperationalCounts(opened = false) { const cache = this.operationalCounts(), read = cache[opened ? 'open' : 'read'](Date.now(), this.recordMarker()); return read.counts ? { ...read, addedSince: cache.addedSince(read.counts), counts: { ...read.counts, coverage: applyNeedOverrides(this.db, read.counts.coverage) } } : { ...read, addedSince: false }; }
  /** The operator changes what a record type needs (required, expected, optional) or resets it (need null). */
  setRequirementNeed(input: Parameters<typeof setRequirementNeed>[1]) { const result = setRequirementNeed(this.db, input); invalidateAttention(); return result; }
  /** The operator asked to count again now. */
  recountOperationalCounts() { this.operationalCounts().ask(); return this.readOperationalCounts(); }
  refreshOperationalCounts() { return this.operationalCounts().refresh(); }
  describeRecordTypes() { return describeRecordTypes(); }
  readTypeCoverage() { return readTypeCoverage(this.db, this.recordMarker()); }
  readCoverageGap(type: string, key: string, offset = 0) { return readCoverageGap(this.db, type, key, offset); }
  /** The fixed rules of the attention list, for the background reader's connection (attention/memoryAttention.ts). */
  readMemoryAttentionRules() { return readAttentionRules(this.recordOwner()); }
  /** Null while the kept attention list still serves; otherwise what to give back with the background reader's items. */
  attentionReadNeeded() { this.prepareReview(); return attentionReadNeeded(this.recordOwner()); }
  readMemoryAttention(input: Parameters<typeof readAttention>[1] = {}, rules?: AttentionRuleItems) { return readAttention(this.recordOwner(), input, rules); }
  actOnAttention(input: Parameters<typeof actOnAttention>[1], rules?: AttentionRuleItems) { const result = actOnAttention(this.recordOwner(), input, rules); this.operationalCounts().markStale(); return result; }
  readRecordDossier(id: string) { return readRecordDossier({ ...this.recordOwner(), openIdentitySuggestions: (objectId: string) => this.openIdentitySuggestions(objectId) }, id); }
  actOnRecord(input: Parameters<typeof actOnRecord>[1]) { const result = actOnRecord(this.recordOwner(), input); this.operationalCounts().markStale(); return result; }
  // Followed records (attention/follows.ts): reads start no model run; writes change only the follow row.
  readFollowState(id: string) { return readFollowState(this.recordOwner(), id); }
  setFollow(id: string, follow: boolean) { const state = follow ? followRecord(this.recordOwner(), id) : unfollowRecord(this.recordOwner(), id); invalidateAttention(); return state; }
  markFollowSeen(id: string) { const state = markFollowSeen(this.recordOwner(), id); invalidateAttention(); return state; }
  listFollows() { return listFollows(this.recordOwner()); }
  followAttention() { return followAttention(() => this.recordOwner()); }
  /** Accept or reject a link a producer proposed that failed validation (23 Nov). Accept writes it reviewed by the operator. */
  decideSuggestedLink(input: Parameters<typeof decideRelationCandidate>[1]) {
    const result = decideRelationCandidate({ db: this.db, writeRelation: (relation) => this.upsertWorldMemoryRelation(relation) }, input);
    invalidateAttention(); this.operationalCounts().markStale(); return result;
  }
  /** Memory Review (attention/reviewBoard.ts): everything that waits for the person, grouped into decisions. A read. */
  readReviewBoard(input: ReviewBoardInput = {}) { return readReviewBoard(this.db, this.openIdentityPairs(), input); }
  private openIdentityPairs() { return this.getWorldMemoryIdentityCandidatePage({ status: 'review', limit: 100 }).candidates; }
  /** What the board's read needs and the background reader's read-only connection cannot make itself. */
  prepareReview() { ensureRecordActions(this.db); ensureRelationCandidateIndexes(this.db); }
  private reviewOwner(): ReviewOwner {
    const owner = this.recordOwner(), status = (projectionId: string) => (this.db.prepare('SELECT status FROM intel_news_memory_projections WHERE id = ?').get(projectionId) as { status: string } | undefined)?.status || null;
    return {
      db: this.db, readObject: owner.readObject, articleStatus: status,
      confirmObject: (objectId, decision, note) => { actOnRecord(owner, { id: objectId, action: decision, comment: note }); },
      reopenObject: (objectId, from) => this.reopenReviewedObject(objectId, from),
      decideLink: (candidateId, decision, comment) => {
        const ends = this.db.prepare('SELECT source_object_id s, target_object_id t, requested_relation_type type FROM intel_world_memory_relation_candidates WHERE id = ?').get(candidateId) as { s: string; t: string; type: string };
        // Undo withdraws only a link that this decision wrote, never one that was there before.
        const before = this.db.prepare('SELECT 1 FROM intel_world_memory_relations WHERE source_object_id = ? AND target_object_id = ? AND +relation_type = ? AND +deleted_at IS NULL').get(ends.s, ends.t, ends.type);
        const { relation } = decideRelationCandidate({ db: this.db, writeRelation: (input) => this.upsertWorldMemoryRelation(input) }, { id: candidateId, decision, comment });
        return relation && !before ? { relationId: relation.id } : {};
      },
      reopenLink: (candidateId, relationId) => this.db.transaction(() => {
        const accepted = relationId ? this.getWorldMemoryRelation(relationId) : null;
        if (accepted && accepted.metadata.relationCandidateId === candidateId) this.deleteWorldMemoryRelation(accepted.id, 'review_undone');
        reopenRelationCandidate(this.db, candidateId);
      })(),
      pairOpen: (candidateId) => { const row = this.worldMemoryIdentityCandidateRow(candidateId); return row?.status === 'review' && Boolean(this.worldMemoryIdentityCandidateFromRow(row)); },
      joinPair: (candidateId) => ({ mergeId: (this.mergeWorldMemoryIdentityCandidate(candidateId, { reason: 'Joined in Review' }).report as { mergeId: string }).mergeId }),
      keepPairApart: (candidateId) => { this.reviewWorldMemoryIdentityCandidate(candidateId, 'rejected'); },
      reopenPair: (candidateId, mergeId) => this.reopenIdentityPair(candidateId, mergeId),
      addArticle: (projectionId, sourceOnly, note) => {
        const result = this.reviewCanonicalNewsProjection(projectionId, { decision: status(projectionId) === 'failed' ? 'retry' : 'approve', reason: note || 'Added in Review' });
        if (result.item.projection.status !== 'projected') throw Object.assign(new Error(result.item.projection.error || 'The article could not be saved.'), { statusCode: 409 });
        if (!sourceOnly) this.promoteCanonicalNewsProjection(projectionId, { reason: note || 'Added in Review' });
      },
      leaveOutArticle: (projectionId, note) => { this.reviewCanonicalNewsProjection(projectionId, { decision: 'reject', reason: note || 'Left out in Review' }); },
      removeArticle: (projectionId) => { this.reviewCanonicalNewsProjection(projectionId, { decision: 'revoke', reason: 'Undone in Review' }); },
      reopenArticle: (projectionId) => this.reopenCanonicalNewsProjection(projectionId),
    };
  }
  /** One answer or one undo, in one commit. A refusal comes back in plain words; the other answers of the group go on. */
  private reviewStep(ref: string, work: () => ReviewOutcome): ReviewOutcome {
    try { return this.inOneCommit(work); }
    catch (error) {
      const known = error as { statusCode?: number; message?: string };
      if (!known.statusCode) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'review-decision-failed', message: String(known.message || error).slice(0, 200) }));
      return { ref, ok: false, error: known.statusCode && known.message ? known.message : 'This could not be saved. Try again.' };
    } finally { invalidateAttention(); }
  }
  decideReview(input: ReviewAnswerInput) { return this.reviewStep(input.ref, () => decideReviewItem(this.reviewOwner(), input)); }
  undoReview(receipt: ReviewReceipt) { return this.reviewStep(receipt.ref, () => undoReviewItem(this.reviewOwner(), receipt)); }
  /** After a group of answers: the counted lists look again. */
  finishReview() { invalidateAttention(); this.operationalCounts().markStale(); }
  /** Undo of a person's confirmation or rejection: the record waits again, and the weight that the answer added is taken
   * out of its confidence. Only for a record this person reviewed; the caller writes the history. */
  private reopenReviewedObject(objectId: string, from: 'verified' | 'rejected') {
    const row = this.db.prepare('SELECT review_status, metadata_json FROM intel_world_memory_objects WHERE id = ? AND deleted_at IS NULL').get(objectId) as { review_status: string; metadata_json: string } | undefined;
    const { reviewedAt, reviewedBy, ...metadata } = parseJson<Record<string, unknown>>(row?.metadata_json, {});
    if (!row || row.review_status !== from || reviewedBy !== 'operator' || typeof reviewedAt !== 'string') throw Object.assign(new Error('This record was changed since. Open it to change it again.'), { statusCode: 409 });
    if (metadata.identityReviewRequired !== true) metadata.reviewRequired = true;
    const at = nowIso();
    this.db.prepare(`UPDATE intel_world_memory_objects SET review_status = 'unreviewed', metadata_json = ?, starting_direction = CASE WHEN starting_direction = -1 THEN 1 ELSE starting_direction END,
      revision = revision + 1, updated_at = ? WHERE id = ?`).run(stringify(metadata), at, objectId);
    this.db.prepare(`UPDATE intel_world_memory_confidence_contributions SET is_active = CASE WHEN created_at >= @since THEN 0 ELSE is_active END, direction = 1, updated_at = @at
      WHERE target_type = 'object' AND target_id = @id AND source_id IS NULL AND contribution_type IN ('operator_review','legacy_baseline') AND updated_at >= @since`).run({ since: reviewedAt, at, id: objectId });
    this.dropConfidenceTotals('object', objectId);
    this.recalculateWorldMemoryConfidence('object', objectId);
  }
  /** Undo of a decision about a pair: a join is reversed through its journal, and the pair waits again. The "keep apart"
   * mark goes only when it came from this decision. */
  private reopenIdentityPair(candidateId: string, mergeId?: string) {
    this.db.transaction(() => {
      if (mergeId) this.reverseWorldMemoryMerge(mergeId, { reason: 'Undone in Review' });
      const row = this.worldMemoryIdentityCandidateRow(candidateId);
      if (!row) throw Object.assign(new Error('This pair is no longer there.'), { statusCode: 404 });
      const pair = [row.left_source_id, row.right_source_id].map((sourceId, index) => this.findWorldMemoryObjectForCandidateMention(String(sourceId), String(index ? row.right_local_ref : row.left_local_ref))?.id || '').sort();
      this.db.prepare("DELETE FROM intel_world_memory_identity_exclusions WHERE left_id = ? AND right_id = ? AND reason IN ('identity_candidate_rejected','Undone in Review')").run(...pair);
      this.db.prepare("UPDATE intel_world_memory_identity_candidates SET status = 'review', updated_at = ? WHERE id = ? AND status <> 'review'").run(nowIso(), candidateId);
    })();
  }
  /** A left-out article waits again, for Undo and for "Put back". An article whose saved source was taken out of Memory
   * stays out: its withdrawal is final for this version (a newer version of the article waits on its own). */
  reopenCanonicalNewsProjection(projectionId: string) {
    const row = this.db.prepare('SELECT status, review_status, world_memory_source_id source FROM intel_news_memory_projections WHERE id = ?').get(projectionId) as { status: string; review_status: string; source: string | null } | undefined;
    if (!row) throw Object.assign(new Error('Canonical News projection was not found.'), { statusCode: 404 });
    if (row.status === 'pending') return;
    if (row.status !== 'skipped' || row.review_status !== 'rejected') throw Object.assign(new Error('Only an article that was left out can be put back.'), { statusCode: 409 });
    if (row.source) throw Object.assign(new Error('This article was taken out of Memory for good. A newer version of it can still be added.'), { statusCode: 409 });
    const identity = resolveCanonicalNewsReviewIdentity({}), at = nowIso();
    this.db.transaction(() => {
      this.db.prepare(`UPDATE intel_news_memory_projections SET status = 'pending', review_status = 'pending', reviewed_by = NULL, operator_label = NULL, review_reason = NULL, reviewed_at = NULL,
        error = NULL, updated_at = ? WHERE id = ?`).run(at, projectionId);
      this.appendCanonicalNewsProjectionEvent({ projectionId, eventType: 'retry_requested', actor: identity.actor, reason: 'Put back', details: { lifecycleAction: 'reopened', previousStatus: 'skipped', operatorLabel: identity.operatorLabel, surface: identity.surface } });
    })();
  }
  /** Types News article records created before articles carried a subtype. Bounded. */
  /** Backfill of older News article records; once a run finds none, it is skipped for this process (each run read
   * 1,166 untyped records' metadata, about 4 s, on every Unified Files open; 22 Nov). New articles are typed at ingest.
   * (A canonical-key prefilter was tried and reverted: records whose metadata names a News article under another
   * key must still be typed; memoryHealth plants one.) */
  /** Small persisted markers for one-time maintenance passes (operational state, rebuildable). */
  maintenanceMarker(key: string): string | undefined {
    this.db.exec('CREATE TABLE IF NOT EXISTS intel_maintenance_markers(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
    return (this.db.prepare('SELECT value FROM intel_maintenance_markers WHERE key=?').get(key) as { value: string } | undefined)?.value;
  }
  setMaintenanceMarker(key: string, value: string) {
    this.db.exec('CREATE TABLE IF NOT EXISTS intel_maintenance_markers(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
    this.db.prepare('INSERT INTO intel_maintenance_markers(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  }
  /** Highest record rowid: new records get higher rowids, so a pass that has checked up to it is complete. */
  objectsHighWatermark() { return Number((this.db.prepare('SELECT max(rowid) n FROM intel_world_memory_objects').get() as { n: number | null }).n || 0); }
  private newsArticleTypingCursor: number | null = null;
  /** Backfill of older News article records, in windows of 1,500 rowids per call. Progress is persisted, so after a
   * restart only records added since are checked (the first Unified Files open after launch used to wait about
   * 2-4 s for a pass that changed nothing; 22 Nov). New articles are typed at ingest. */
  typeNewsArticleRecords(limit = 2000) {
    const last = this.objectsHighWatermark();
    if (this.newsArticleTypingCursor === null) this.newsArticleTypingCursor = Number(this.maintenanceMarker('newsArticleTypingThrough') || 0);
    if (this.newsArticleTypingCursor >= last) return 0;
    const from = this.newsArticleTypingCursor, end = Math.min(from + 1500, last);
    const result = this.db.prepare(`UPDATE intel_world_memory_objects SET subtype = 'news_article', revision = revision + 1, updated_at = ?
      WHERE rowid IN (SELECT rowid FROM intel_world_memory_objects WHERE rowid > ? AND rowid <= ? AND kind = 'evidence' AND COALESCE(subtype, '') = ''
        AND json_extract(metadata_json, '$.upstreamId') LIKE 'canonical-news-article:%' LIMIT ?)`).run(nowIso(), from, end, Math.max(1, Math.min(5000, limit)));
    // A window is finished unless the limit was reached inside it.
    if (result.changes < Math.max(1, Math.min(5000, limit))) { this.newsArticleTypingCursor = end; this.setMaintenanceMarker('newsArticleTypingThrough', String(end)); }
    return result.changes;
  }
  /** Newest Stock Desk snapshot payloads, for provider-reported instrument names. */
  listMarketSnapshotPayloads(limit = 200) {
    return (this.db.prepare(`SELECT json_extract(metadata_json,'$.marketSnapshot') snapshot, json_extract(metadata_json,'$.symbols') symbols FROM intel_world_memory_objects INDEXED BY idx_memory_library_subtype WHERE ${librarySubtypeSql()}='market_workspace_snapshot' AND deleted_at IS NULL AND subtype='market_workspace_snapshot' AND sensitivity IN ('public','internal') AND coalesce(json_extract(metadata_json,'$.view'),'')<>'portfolio' ORDER BY updated_at DESC LIMIT ?`).all(Math.max(1, Math.min(500, limit))) as Array<{ snapshot: string | null; symbols: string | null }>)
      .map(row => ({ snapshot: parseJson<unknown>(row.snapshot || 'null', null), symbols: parseJson<unknown[]>(row.symbols || '[]', []).filter((item): item is string => typeof item === 'string') }));
  }
  studioReportStatus(reportId:string,purpose:StudioPurpose='display'){return this.withWorldMemoryReadSnapshot(()=>studioReportStatus(this.db,this,reportId,purpose));}
  studioReadPin(recordId:string,sourceId:string,namespace:string,work?:{remaining:number}){
    return this.withWorldMemoryReadSnapshot(()=>studioReadPin(this.db,this,recordId,sourceId,namespace,work));
  }
  readEchoMemoHeader(ref:EchoMemoReadRef) { return this.withWorldMemoryReadSnapshot(()=>echoMemoHeader(this.db,this,ref)); }
  readEchoMemo(ref:EchoMemoReadRef) { return this.withWorldMemoryReadSnapshot(()=>readEchoMemo(this.db,this,ref)); }
  checkEchoMemo(ref:EchoMemoReadRef,original:unknown) { return this.withWorldMemoryReadSnapshot(()=>checkEchoMemo(this.db,this,ref,original)); }
  echoMemoLifecycle(id:string) { return readEchoMemoLifecycle(this.db,this,id); }
  withdrawEchoMemo(sourceId:string,reason:string,hard:boolean) { return withdrawEchoMemo(this.db,this,sourceId,reason,hard); }
  restoreEchoMemo(sourceId:string,pin:string) { return this.db.transaction(()=>restoreEchoMemo(this.db,this,sourceId,pin))(); }
  /** Unified Memory Trash (3 Dec 2026): bounded reads and short write batches (sources/appDataTrash). */
  liveAppDataByApp() { return liveAppDataByApp(this.db); }
  moveAppDataToTrash(sourceApp: string) { return this.db.transaction(() => moveAppDataToTrash(this.db, this, sourceApp))(); }
  /** A source file and the record that stands for it leave and return together (sources/fileTrash). */
  moveRecordsToTrash(objectIds: unknown, preview = false) { return this.db.transaction(() => moveRecordsToTrash(this.db, this, objectIds, preview))(); }
  trashRecordsOfFiles(originalIds: string[]) { return this.db.transaction(() => trashRecordsOfFiles(this.db, this, originalIds))(); }
  restoreRecordsOfFile(originalId: string, trashedAt?: string) { return this.db.transaction(() => restoreRecordsOfFile(this.db, this, originalId, trashedAt))(); }
  deleteRecordsOfFile(originalId: string, trashedAt?: string) { return deleteRecordsOfFile(this.db, this, originalId, trashedAt); }
  keptFiles() { const files = keptOriginalIds(this.db); return { count: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0) }; }
  /** One short batch of kept files, with their records. */
  moveFilesToTrash(limit = 25) {
    const files = keptOriginalIds(this.db), batch = files.slice(0, limit).map(file => file.id);
    const records = this.db.transaction(() => { trashOriginalRows(this.db, batch, true); return trashRecordsOfFiles(this.db, this, batch); })();
    return { moved: batch.length, records, more: files.length > batch.length };
  }
  previewTrashedRecord(sourceId: string,expectedVersion?:string) {
    return trashedRecordPreview(this.db, this, sourceId, {
      // The kept envelope of this exact revision; readStructuredMemoryPayload refuses withdrawn sources for every other reader.
      payload: source => { const row = this.db.prepare('SELECT * FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(source.id, 'saved-file-' + source.contentHash) as any; const text = row ? this.decryptWorldMemoryText(row) : ''; return text && sha256(text) === row.sha256 ? JSON.parse(text) : null; },
      text: source => { const rows = this.db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index LIMIT 8').all(source.id) as any[]; return rows.length === 1 ? this.decryptWorldMemoryText(rows[0]) : rows.map(row => this.decryptWorldMemoryText(row)).join('\n'); },
    },Date.now(),expectedVersion);
  }
  readTrashedAppData(input: { sourceApp?: string; cursor?: string | null; limit?: number } = {}) { return readTrashedAppData(this.db, this, input); }
  trashedAppDataCounts() { return trashedAppDataCounts(this.db); }
  restoreTrashedAppData(selection: TrashSelection) { return restoreTrashedAppData(this.db, this, selection); }
  deleteTrashedAppData(selection: TrashSelection) { return deleteTrashedAppData(this.db, this, selection); }
  /** Immutable as-of evidence: membership frozen by reference, access rechecked on read. */
  // Prepared statements live with this connection. Authorization never does.
  private predictionInputCheck?: Database.Statement;
  private predictionSupport?: Database.Statement;
  predictionAudienceAllows(sourceIds: readonly string[], objectIds: readonly string[] = [],
    purpose: 'display' | 'local' | 'cloud' = 'display'): boolean {
    if (sourceIds.length > 2000 || objectIds.length > 48) return false;
    const ids = new Set(sourceIds);
    let remaining = 4000;
    for (const id of new Set(objectIds)) {
      const object = this.getWorldMemoryObjectIdentity(id);
      if (!object || object.id !== id || object.reviewStatus === 'rejected' || object.quarantineStatus !== 'clear') return false;
      if (typeof object.metadata?.originSourceId === 'string') ids.add(object.metadata.originSourceId);
      const support = this.predictionSupport ??= this.db.prepare(`SELECT owned.source_id, s.deleted_at
        FROM (${objectSourceIdsSql('?',true)}) owned
        CROSS JOIN intel_world_memory_sources s ON s.id=owned.source_id LIMIT ?`);
      const rows = support.all(id,id,remaining+1) as Array<{source_id:string;deleted_at:string|null}>;
      if (rows.length > remaining) return false;
      remaining -= rows.length;
      for (const row of rows) if (row.deleted_at === null) ids.add(row.source_id);
    }
    if (!ids.size) return true;
    if (ids.size > 2000 || [...ids].some(id => !id || typeof id !== 'string')) return false;
    const query = this.predictionInputCheck ??= this.db.prepare(predictionAudienceSql());
    const result = query.get(JSON.stringify([...ids]),purpose,purpose) as {n:number;blocked:number};
    return result.n >= ids.size && result.n <= 2000 && result.blocked === 0;
  }

  freezeEvidencePack(input:FreezeEvidencePackInput, audience?:'predictions'){
    return freezeEvidencePack(this.db,this,input,audience==='predictions'?ids=>this.predictionAudienceAllows(ids):undefined);
  }
  /** How many sources are linked to a subject, up to a limit. */
  countSubjectSources(objectId:string,limit?:number){return countSubjectSources(this.db,objectId,limit);}
  /** Connected analysis (22 Nov 2026): event chains over canonical relationships and frozen
   * chains with version-bound dependencies. Reads only, except the frozen chain's own capture. */
  private analysisChainOwner(){
    return {db:this.db,getWorldMemoryObject:(id:string)=>this.getWorldMemoryObject(id),listWorldMemoryRelations:(input:WorldMemoryRelationReadInput)=>this.listWorldMemoryRelations(input),
      getWorldMemorySourceById:(id:string)=>this.getWorldMemorySourceById(id),retainLibraryCapture:(envelope:WorldMemoryIngressEnvelopeV2)=>this.retainLibraryCapture(envelope),
      readStructuredMemoryPayload:(sourceId:string,namespace:string)=>this.readStructuredMemoryPayload(sourceId,namespace),parentSourcePolicies:(ids:string[])=>this.parentSourcePolicies(ids),
      parentRecordPolicies:(ids:string[])=>this.parentRecordPolicies(ids)};
  }
  readEventChain(input:EventChainInput){return readEventChain(this.analysisChainOwner(),input);}
  /** Events of a chain that belong together by recorded facts, for the drawing only. */
  readEventChainGroups(chain:EventChain){return eventChainGroups(this,chain);}
  freezeAnalysisChain(input:FreezeAnalysisChainInput){return freezeAnalysisChain(this.analysisChainOwner(),input);}
  readAnalysisChain(bundleId:string){return readAnalysisChain(this.analysisChainOwner(),bundleId);}
  /** Which of these records are the person's own, and whether a public record carries a word (F-465, search/ownRecords.ts). */
  ownRecordIds(ids:readonly string[]){return ownRecordIds(this.db,ids);}
  knownInPublic(word:string){return knownInPublic(this.db,word);}
  readEvidencePack(packId:string,now?:Date){return readEvidencePack(this.db,this,packId,now);}
  evidenceLearnedSince(objectId:string,since:string,limit?:number){return evidenceLearnedSince(this.db,this,objectId,since,limit);}
  readMemoryRecord(query:MemoryRecordQuery){return readMemoryRecord(this.db,this,query,row=>this.worldSourceFromRow(row),row=>this.worldChunkFromRow(row,true));}
  retainReaderAnalysis(source:ReaderAnalysisSource,input:ReaderSummaryInput,result:ReaderSummary) { return retainCanonicalReaderAnalysis(this.db,this,source,input,result,text=>this.encryptWorldMemoryText(text)); }
  readReaderAnalysis(query:Parameters<typeof readCanonicalReaderAnalysis>[2]) { return readCanonicalReaderAnalysis(this.db,this,query,row=>this.decryptWorldMemoryText(row)); }
  readerAnalysisCandidates(selection:import('../../../shared/backgroundReader').BackgroundReaderSettings) { return readerAnalysisCandidates(this.db,selection); }
  projectReaderEntities(source: ReaderAnalysisSource, input: ReaderSummaryInput, summary: ReaderSummary) { return projectReaderEntities(this.db, this, source, input, summary); }

  lensMemoryOwner(){
    return new LensMemory(this.db,this,envelope=>{
      lensWrites.add(envelope);
      try{return this.retainLibraryCapture(envelope);}
      finally{lensWrites.delete(envelope);}
    });
  }

  getWorldMemorySourceById(sourceId: string) {
    const source=this.getWorldMemorySourceForWrite(sourceId);
    if(source?.metadata.linkedSituationAlert===true && !this.db.prepare(`SELECT 1 FROM intel_world_memory_sources s WHERE s.id=? AND ${linkedSituationAlertCurrentSql('s','source')}`).get(sourceId)) return null;
    return source;
  }

  /** Internal mutation paths must still find a masked original in order to
   * preserve it and prevent a stale write from creating a replacement. */
  private getWorldMemorySourceForWrite(sourceId:string) {
    return readWorldMemorySourceById({db:this.db,sourceFromRow:row=>this.worldSourceFromRow(row)},sourceId);
  }

  listWorldMemoryDatasets(input: { projectId?: string | null; includeDeleted?: boolean; limit?: number } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!input.includeDeleted) clauses.push('deleted_at IS NULL');
    if (input.projectId) { clauses.push('(project_id = ? OR project_id IS NULL)'); params.push(input.projectId); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.max(1, Math.min(Number(input.limit || 250), 2_000)));
    return (this.db.prepare(`SELECT * FROM intel_world_memory_datasets ${where} ORDER BY updated_at DESC LIMIT ?`).all(...params) as any[]).map((row) => this.worldDatasetFromRow(row));
  }

  upsertWorldMemoryDataset(input: Partial<WorldMemoryDataset> & { id?: string; name: string }) {
    const at = nowIso();
    const dataset: WorldMemoryDataset = {
      id: input.id || id('wmds'),
      name: input.name,
      description: input.description || null,
      projectId: input.projectId || null,
      sensitivity: input.sensitivity || 'internal',
      tags: Array.from(new Set((input.tags || []).map(String).filter(Boolean))).slice(0, 64),
      labels: Array.from(new Set((input.labels || []).map(String).filter(Boolean))).slice(0, 64),
      metadata: input.metadata || {},
      sourceCount: Number(input.sourceCount || 0),
      byteSize: Number(input.byteSize || 0),
      createdAt: input.createdAt || at,
      updatedAt: at,
      deletedAt: input.deletedAt || null,
      deletedReason: input.deletedReason || null,
    };
    this.db.prepare(`
      INSERT INTO intel_world_memory_datasets
      (id, name, description, project_id, sensitivity, tags_json, labels_json, metadata_json, source_count, byte_size, created_at, updated_at, deleted_at, deleted_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
        project_id = excluded.project_id, sensitivity = excluded.sensitivity, tags_json = excluded.tags_json,
        labels_json = excluded.labels_json, metadata_json = excluded.metadata_json, updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at, deleted_reason = excluded.deleted_reason
    `).run(dataset.id, dataset.name, dataset.description, dataset.projectId, dataset.sensitivity, stringify(dataset.tags), stringify(dataset.labels), stringify(dataset.metadata), dataset.sourceCount, dataset.byteSize, dataset.createdAt, dataset.updatedAt, dataset.deletedAt, dataset.deletedReason);
    return dataset;
  }

  updateWorldMemorySource(sourceId: string, input: {
    title?: string;
    tags?: string[];
    labels?: string[];
    datasetId?: string | null;
    projectId?: string | null;
    sensitivity?: WorldMemorySensitivity;
    metadata?: Record<string, unknown>;
  }) {
    const row = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as any;
    if (!row) throw Object.assign(new Error('World memory source not found.'), { statusCode: 404 });
    const current = this.worldSourceFromRow(row);
    const next = {
      title: input.title == null ? current.title : String(input.title).slice(0, 300),
      tags: input.tags ? Array.from(new Set(input.tags.map(String).filter(Boolean))).slice(0, 64) : current.tags,
      labels: input.labels ? Array.from(new Set(input.labels.map(String).filter(Boolean))).slice(0, 64) : current.labels,
      datasetId: input.datasetId === undefined ? current.datasetId : input.datasetId,
      projectId: input.projectId === undefined ? current.projectId : input.projectId,
      sensitivity: input.sensitivity || current.sensitivity,
      metadata: input.metadata ? { ...current.metadata, ...input.metadata } : current.metadata,
      updatedAt: nowIso(),
    };
    const save = () => this.db.prepare(`
      UPDATE intel_world_memory_sources
      SET title = ?, tags_json = ?, labels_json = ?, dataset_id = ?, project_id = ?, sensitivity = ?, metadata_json = ?, updated_at = ?
      WHERE id = ?
    `).run(next.title, stringify(next.tags), stringify(next.labels), next.datasetId || null, next.projectId || null, next.sensitivity, stringify(next.metadata), next.updatedAt, sourceId);
    if (sourceId.startsWith('sports-desk:v2:')) this.inWorldMemoryTransaction(() => {
      if (input.metadata && ['sectionHash','worldMemoryDelivery','policyEnvelope'].some(k=>Object.hasOwn(input.metadata!,k))) throw sectionUnavailable();
      save();
      const ids = (this.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id=?').all(sourceId) as {object_id:string}[]).map(r=>r.object_id);
      repairSportsSource(this.db,sourceId,ids,changed=>this.refreshSportsLinks(changed),true);
      this.syncDerivedWithdrawals([sourceId,...ids]);
    });
    else save();
    return this.worldSourceFromRow(this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as any);
  }

  deleteWorldMemorySource(sourceId: string, input: { reason?: string; hard?: boolean } = {}) {
    const row = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as any;
    if (!row) return false;
    const reason = String(input.reason || 'operator_deleted').slice(0, 240);
    const source = this.worldSourceFromRow(row);
    const linkedObjectIds = (this.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ?').all(sourceId) as any[]).map((item) => String(item.object_id));
    const lifecycle = this.db.prepare('SELECT * FROM intel_world_memory_source_lifecycle WHERE source_id = ?').get(sourceId) as any;
    const currentGeneration = Number.isSafeInteger(Number(lifecycle?.generation)) ? Number(lifecycle.generation) : 0;
    const alreadyDeleted = Boolean(row.deleted_at) || lifecycle?.state === 'deleted';
    // Repeating a soft delete is a no-op. A hard delete may still be used to
    // finish removal after a previous soft tombstone, but it reuses the same
    // generation so old deliveries remain blocked without creating churn.
    if (alreadyDeleted && !input.hard) return true;
    const generation = alreadyDeleted ? currentGeneration : currentGeneration + 1;
    const at = nowIso();
    const delivery = source.metadata?.worldMemoryDelivery && typeof source.metadata.worldMemoryDelivery === 'object'
      ? source.metadata.worldMemoryDelivery as Record<string, unknown>
      : {};
    const contentRevision = typeof delivery.contentRevision === 'string' ? delivery.contentRevision : source.contentHash;
    const policyRevision = typeof delivery.policyRevision === 'string' ? delivery.policyRevision : null;
    const sourceRevision = typeof delivery.sourceRevision === 'string' ? delivery.sourceRevision : null;
    const sourceRevisionNumber = fileRevisionNumber(source,lifecycle?.source_revision_number,delivery.sourceRevisionNumber);
    const traces = input.hard ? tracesOfSource(this.db, sourceId) : null;
    const remove = this.db.transaction(() => {
      if(source.sourceKind==='market_context')this.reconcileMarketSupport(sourceId,linkedObjectIds,source.metadata.dependencyGroupKey,false);
      this.setWorldMemorySourceConfidenceContributionsActive(sourceId, false);
      if (!alreadyDeleted) {
        this.db.prepare(`
          INSERT INTO intel_world_memory_tombstones
          (id, former_source_id, former_title, source_app, scope_key, dataset_id, deletion_reason, metadata_json, deleted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id('wmtomb'), source.id, source.title, source.sourceApp, source.scopeKey, source.datasetId || null, reason, stringify({ hard: Boolean(input.hard), labels: source.labels, tags: source.tags }), at);
      }
      this.db.prepare(`
        INSERT INTO intel_world_memory_source_lifecycle
          (source_id, generation, state, content_revision, policy_revision, source_revision, source_revision_number, deleted_reason, updated_at)
        VALUES (?, ?, 'deleted', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_id) DO UPDATE SET
          generation = excluded.generation,
          state = 'deleted',
          content_revision = excluded.content_revision,
          policy_revision = excluded.policy_revision,
          source_revision = excluded.source_revision,
          source_revision_number = excluded.source_revision_number,
          deleted_reason = excluded.deleted_reason,
          updated_at = excluded.updated_at
      `).run(sourceId, generation, contentRevision, policyRevision, sourceRevision, sourceRevisionNumber, reason, at);
      const affectedRelationIds = (this.db.prepare('SELECT relation_id FROM intel_world_memory_relation_sources WHERE source_id = ?').all(sourceId) as any[])
        .map((item) => String(item.relation_id));
      const refreshAffectedRelations = (deletedReason: string) => {
        affectedRelationIds.forEach((relationId) => {
          if (this.refreshWorldMemoryRelationEvidence(relationId)) return;
          this.db.prepare(`UPDATE intel_world_memory_relations SET deleted_at = ?, deleted_reason = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND deleted_at IS NULL`)
            .run(at, deletedReason, at, relationId);
        });
      };
      if (input.hard) {
        const affectedObjectIds = (this.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ?').all(sourceId) as any[]).map((item) => String(item.object_id));
        // Retained Reader analysis is paid, revision-bound work; never discard it as a
        // side effect of permanent source removal. Withdraw the source instead.
        if (this.db.prepare('SELECT 1 FROM intel_reader_analysis_versions WHERE source_id = ? UNION ALL SELECT 1 FROM intel_reader_article_analysis WHERE source_id = ? LIMIT 1').get(sourceId, sourceId)) {
          throw Object.assign(new Error('This source has retained Reader analysis. Withdraw it instead of permanently deleting it.'), { statusCode: 409 });
        }
        this.deleteWorldVectorsForSource(sourceId);
        // The source's own structured payloads are its content; a permanent removal
        // removes them too (their foreign key has no cascade, which made every hard
        // delete of a Library capture fail).
        this.db.prepare('DELETE FROM intel_world_memory_payloads WHERE source_id = ?').run(sourceId);
        this.db.prepare('DELETE FROM intel_world_memory_identity_admissions WHERE source_id=?').run(sourceId);
        const forgetInverse=this.db.prepare('DELETE FROM intel_world_memory_entity_inverse WHERE object_id=?');
        const forgetAnnotation=this.db.prepare('DELETE FROM intel_world_memory_entity_edits WHERE object_id=? AND owned=0');
        const editedOwners=this.db.prepare('SELECT object_id FROM intel_world_memory_annotation_owners WHERE source_id=?')
          .all(sourceId) as Array<{object_id:string}>;
        for(const {object_id} of editedOwners){if(forgetAnnotation.run(object_id).changes)forgetInverse.run(object_id);}
        this.db.prepare('DELETE FROM intel_world_memory_sources WHERE id = ?').run(sourceId);
        if (affectedObjectIds.length) {
          // Shared live objects survive, but their provenance/source-scoped
          // visibility changed too. Advance their epoch just like soft deletion;
          // otherwise a source-scoped cursor can silently mix two snapshots.
          this.db.prepare(`UPDATE intel_world_memory_objects SET
            deleted_at = CASE WHEN NOT EXISTS (SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id = intel_world_memory_objects.id) THEN COALESCE(deleted_at, ?) ELSE deleted_at END,
            deleted_reason = CASE WHEN NOT EXISTS (SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id = intel_world_memory_objects.id) THEN 'source_hard_deleted' ELSE deleted_reason END,
            updated_at = ?, revision = revision + 1
            WHERE id IN (${affectedObjectIds.map(() => '?').join(',')}) AND
              (deleted_at IS NULL OR NOT EXISTS (SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id = intel_world_memory_objects.id))`)
            .run(at, at, ...affectedObjectIds);
        }
        refreshAffectedRelations('source_hard_deleted');
        this.refreshCanonicalNewsArticleHead(source.metadata?.canonicalArticleId);
      repairSportsSource(this.db,sourceId,linkedObjectIds,ids=>this.refreshSportsLinks(ids));
      if(source.sourceKind==='market_context' && source.sourceApp==='stock-desk') repairMarketHeads(this.db,linkedObjectIds,id=>this.getWorldMemorySourceById(id));
        this.syncDerivedWithdrawals([sourceId, ...linkedObjectIds]);
        eraseAfterHardDelete(this.db, sourceId, affectedObjectIds, traces!);
        return;
      }
      this.db.prepare('UPDATE intel_world_memory_sources SET deleted_at = ?, deleted_reason = ?, updated_at = ? WHERE id = ?')
        .run(at, reason, at, sourceId);
      this.db.prepare(`UPDATE intel_world_memory_objects SET updated_at = ?, revision = revision + 1 WHERE id IN (SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ?)`)
        .run(at, sourceId);
      refreshAffectedRelations('source_deleted');
      this.refreshCanonicalNewsArticleHead(source.metadata?.canonicalArticleId);
      repairSportsSource(this.db,sourceId,linkedObjectIds,ids=>this.refreshSportsLinks(ids));
      if(source.sourceKind==='market_context' && source.sourceApp==='stock-desk') repairMarketHeads(this.db,linkedObjectIds,id=>this.getWorldMemorySourceById(id));
      this.syncDerivedWithdrawals([sourceId, ...linkedObjectIds]);
    });
    if (input.hard) overwritingFreedSpace(this.db, remove); else remove();
    if (!input.hard) this.worldMemoryRecallRevision = (this.worldMemoryRecallRevision || 0) + 1;
    return true;
  }

  revokeResearchPluginGrant(sourceId: string) {
    this.db.transaction(() => {
      const grant = this.getWorldMemorySourceById(sourceId);
      if (!grant || grant.metadata.researchPluginGrant !== true) return;
      if (!grant.deletedAt) this.deleteWorldMemorySource(sourceId, { reason: 'plugin_connection_revoked' });
      const dependencies = this.db.prepare(`SELECT id FROM intel_world_memory_sources
        WHERE source_app='research' AND deleted_at IS NULL AND (
          json_extract(metadata_json,'$.researchPluginGrantSourceId')=? OR
          EXISTS (SELECT 1 FROM json_each(metadata_json,'$.researchPluginGrantSourceIds') WHERE value=?)
        ) LIMIT 100`);
      for (let batch = dependencies.all(sourceId, sourceId) as Array<{ id: string }>; batch.length;
        batch = dependencies.all(sourceId, sourceId) as Array<{ id: string }>) {
        for (const parent of batch) this.deleteWorldMemorySource(parent.id, { reason: 'plugin_connection_revoked' });
      }
    }).immediate();
  }

  restoreWorldMemorySource(sourceId: string) {
    const row = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as any;
    if (!row) return null;
    const source = this.worldSourceFromRow(row);
    const pluginGrants = Array.isArray(source.metadata.researchPluginGrantSourceIds) ? source.metadata.researchPluginGrantSourceIds :
      typeof source.metadata.researchPluginGrantSourceId === 'string' ? [source.metadata.researchPluginGrantSourceId] : [];
    if (source.deletedReason === 'plugin_connection_revoked' || pluginGrants.some(grantId => {
      const grant = this.getWorldMemorySourceById(String(grantId));
      return !grant || grant.deletedAt || grant.quarantineStatus !== 'clear' || grant.metadata.researchPluginGrant !== true;
    })) return null;
    const linkedObjectIds = (this.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ?').all(sourceId) as any[]).map((item) => String(item.object_id));
    const lifecycle = this.db.prepare('SELECT * FROM intel_world_memory_source_lifecycle WHERE source_id = ?').get(sourceId) as any;
    const currentGeneration = Number.isSafeInteger(Number(lifecycle?.generation)) ? Number(lifecycle.generation) : 0;
    const alreadyLive = !row.deleted_at && lifecycle?.state !== 'deleted';
    const generation = alreadyLive ? currentGeneration : currentGeneration + 1;
    const at = nowIso();
    const delivery = source.metadata?.worldMemoryDelivery && typeof source.metadata.worldMemoryDelivery === 'object'
      ? source.metadata.worldMemoryDelivery as Record<string, unknown>
      : null;
    const updatedMetadata = delivery
      ? {
          ...source.metadata,
          worldMemoryDelivery: { ...delivery, generation },
        }
      : source.metadata;
    const contentRevision = typeof delivery?.contentRevision === 'string' ? delivery.contentRevision : source.contentHash;
    const policyRevision = typeof delivery?.policyRevision === 'string' ? delivery.policyRevision : null;
    const sourceRevision = typeof delivery?.sourceRevision === 'string' ? delivery.sourceRevision : null;
    const sourceRevisionNumber = fileRevisionNumber(source,lifecycle?.source_revision_number,delivery?.sourceRevisionNumber);
    this.db.transaction(() => {
      this.db.prepare(`
        UPDATE intel_world_memory_sources
        SET deleted_at = NULL, deleted_reason = NULL, metadata_json = ?, updated_at = ?
        WHERE id = ?
      `).run(stringify(updatedMetadata), at, sourceId);
      this.db.prepare(`
        INSERT INTO intel_world_memory_source_lifecycle
          (source_id, generation, state, content_revision, policy_revision, source_revision, source_revision_number, deleted_reason, updated_at)
        VALUES (?, ?, 'live', ?, ?, ?, ?, NULL, ?)
        ON CONFLICT(source_id) DO UPDATE SET
          generation = excluded.generation,
          state = 'live',
          content_revision = excluded.content_revision,
          policy_revision = excluded.policy_revision,
          source_revision = excluded.source_revision,
          source_revision_number = excluded.source_revision_number,
          deleted_reason = NULL,
          updated_at = excluded.updated_at
      `).run(sourceId, generation, contentRevision, policyRevision, sourceRevision, sourceRevisionNumber, at);
      this.setWorldMemorySourceConfidenceContributionsActive(sourceId, true);
      if(source.sourceKind==='market_context')this.reconcileMarketSupport(sourceId,linkedObjectIds,source.metadata.dependencyGroupKey,true);
      this.db.prepare(`UPDATE intel_world_memory_objects SET updated_at = ?, revision = revision + 1 WHERE id IN (SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ?)`)
        .run(at, sourceId);
      const relationIds = (this.db.prepare('SELECT relation_id FROM intel_world_memory_relation_sources WHERE source_id = ?').all(sourceId) as any[])
        .map((item) => String(item.relation_id));
      relationIds.forEach((relationId) => this.refreshWorldMemoryRelationEvidence(relationId));
      this.refreshCanonicalNewsArticleHead(source.metadata?.canonicalArticleId);
      repairSportsSource(this.db,sourceId,linkedObjectIds,ids=>this.refreshSportsLinks(ids));
      if(source.sourceKind==='market_context' && source.sourceApp==='stock-desk') repairMarketHeads(this.db,linkedObjectIds,id=>this.getWorldMemorySourceById(id));
      this.syncDerivedWithdrawals([sourceId, ...linkedObjectIds]);
    })();
    return this.worldSourceFromRow(this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as any);
  }

  /** The one article record (F-095) presents its newest revision whose receipt is
   * still live. Withdrawing that receipt falls back to the previous live revision,
   * and restoring it moves forward again; an operator-written description is kept. */
  private refreshCanonicalNewsArticleHead(articleId: unknown) {
    if (typeof articleId !== 'string' || !articleId) return;
    const record = this.resolveWorldMemoryObjectIdentity({ canonicalKey: canonicalNewsArticleObjectKey(articleId) })?.row;
    if (!record || record.deleted_at) return;
    const head = this.db.prepare(`WITH RECURSIVE members(id) AS (SELECT ? UNION SELECT r.source_object_id FROM intel_world_memory_object_redirects r JOIN members ON r.target_object_id=members.id)
      SELECT r.id revision_id,r.revision_number,r.title,r.summary,p.id projection_id,s.id source_id FROM intel_news_memory_projections p
      JOIN intel_news_article_revisions r ON r.id=p.revision_id JOIN intel_world_memory_sources s ON s.id=p.world_memory_source_id
      WHERE r.article_id=? AND +p.status='projected' AND +p.review_status='approved' AND p.promoted_at IS NOT NULL AND s.deleted_at IS NULL AND s.quarantine_status='clear'
        AND EXISTS(SELECT 1 FROM intel_world_memory_promotion_decisions d WHERE d.batch_id=p.promotion_batch_id AND d.candidate_type='object' AND d.canonical_target_id IN (SELECT id FROM members))
      ORDER BY r.revision_number DESC LIMIT 1`).get(record.id, articleId) as any;
    const metadata = parseJson<Record<string, unknown>>(record.metadata_json, {});
    if (!head || metadata.canonicalRevisionId === head.revision_id) return;
    const label = sanitizeWorldMemoryLabel(head.title, 220, { allowAttributedQuote: true, wholeHeadline: true }) || String(record.display_label);
    const description = metadata.descriptionBasis === 'operator' ? String(record.description || '') : String(head.summary || head.title || '').slice(0, 20_000);
    this.db.prepare(`UPDATE intel_world_memory_objects SET display_label=?,normalized_label=lower(?),description=?,metadata_json=json_set(metadata_json,'$.canonicalRevisionId',?,'$.canonicalRevisionNumber',?,'$.canonicalProjectionId',?,'$.originSourceId',?),updated_at=?,revision=revision+1 WHERE id=?`)
      .run(label, label, description, head.revision_id, Number(head.revision_number), head.projection_id, head.source_id, nowIso(), record.id);
  }

  private materializeCanonicalWorldMemoryGraph(source: WorldMemorySource, graph: { nodes: WorldMemoryNode[]; edges: WorldMemoryEdge[] }) {
    const supportedKinds = new Set<WorldMemoryObjectKind>([
      'entity', 'event', 'location', 'identifier', 'evidence', 'claim', 'hypothesis', 'contradiction',
      'agent', 'task', 'investigation_run', 'dataset',
    ]);
    const previousObjectIds = (this.db.prepare('SELECT object_id FROM intel_world_memory_object_sources WHERE source_id = ?').all(source.id) as any[])
      .map((row) => String(row.object_id));
    const previousObjectRows = this.db.prepare(`
      SELECT object.id, object.canonical_key, object.deleted_at, object_source.local_reference, object_source.local_references_json
      FROM intel_world_memory_object_sources object_source
      JOIN intel_world_memory_objects object ON object.id = object_source.object_id
      WHERE object_source.source_id = ? AND object.deleted_at IS NULL
    `).all(source.id) as any[];
    const previousObjectsByLocalReference = new Map<string, any>();
    for (const previousObject of previousObjectRows) {
      const references = Array.from(new Set([
        ...(parseJson<string[]>(previousObject.local_references_json, [])),
        ...(previousObject.local_reference ? [String(previousObject.local_reference)] : []),
      ].map((value) => value.trim()).filter(Boolean)));
      references.forEach((reference) => previousObjectsByLocalReference.set(reference, previousObject));
    }
    const previousRelationIds = (this.db.prepare('SELECT relation_id FROM intel_world_memory_relation_sources WHERE source_id = ?').all(source.id) as any[])
      .map((row) => String(row.relation_id));
    if (previousObjectIds.length) {
      const change = this.trackSourceObjectChanges(source.id);
      this.db.prepare(`
        UPDATE intel_world_memory_confidence_contributions
        SET is_active = 0, updated_at = ?
        WHERE source_id = ? AND target_type = 'object'
          AND target_id IN (${previousObjectIds.map(() => '?').join(',')})
      `).run(nowIso(), source.id, ...previousObjectIds);
      for (const objectId of previousObjectIds) {
        if (this.db.prepare('SELECT id FROM intel_world_memory_objects WHERE id = ?').get(objectId)) {
          this.recalculateWorldMemoryConfidence('object', objectId, change(objectId));
        }
      }
    }
    this.db.prepare('DELETE FROM intel_world_memory_object_sources WHERE source_id = ?').run(source.id);
    this.db.prepare('DELETE FROM intel_world_memory_relation_sources WHERE source_id = ?').run(source.id);

    const nodeObjectIds = new Map<string, string>();
    const nodeKinds = new Map(graph.nodes.map((node) => [node.nodeKey, node.kind as WorldMemoryObjectKind]));
    for (const node of graph.nodes) {
      if (!supportedKinds.has(node.kind as WorldMemoryObjectKind) || !isRenderableWorldMemoryNode(node, { includeInfrastructure: false })) continue;
      const metadata = { ...(source.metadata || {}), ...(node.metadata || {}) };
      const identityScope = String(metadata.identityScope || '').toLowerCase();
      const localObjectId = typeof metadata.objectId === 'string' ? metadata.objectId : null;
      const priorObject = localObjectId ? previousObjectsByLocalReference.get(localObjectId) : null;
      const identifiers = metadata.identifiers && typeof metadata.identifiers === 'object' && !Array.isArray(metadata.identifiers)
        ? metadata.identifiers as Record<string, unknown>
        : Array.isArray(metadata.identifiers)
          ? Object.fromEntries(metadata.identifiers.flatMap((item) => {
            const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
            const scheme = String(record.scheme || '').trim();
            const value = String(record.value || '').trim();
            return scheme && value ? [[scheme, value]] : [];
          }))
          : {};
      const strongIdentifier = ['wikidata', 'lei', 'registrationNumber', 'registration_number', 'domain', 'email', 'phone', 'url']
        .map((key) => [key, identifiers[key]] as const)
        .find(([, value]) => typeof value === 'string' && value.trim().length > 0);
      // Extractor-local references (e1, v2, source-scoped hashes) are useful for
      // linking within one packet, but must never define global identity.
      const upstreamId = identityScope === 'source' ? null : localObjectId;
      const coverageClusterId = node.kind === 'event' && typeof metadata.coverageClusterId === 'string'
        ? metadata.coverageClusterId
        : node.kind === 'event' && typeof source.metadata?.coverageClusterId === 'string'
          ? source.metadata.coverageClusterId
          : null;
      const sourceUrl = typeof metadata.url === 'string'
        ? metadata.url
        : typeof metadata.sourceUrl === 'string'
          ? metadata.sourceUrl
          : null;
      const urlAnchoredEvidence = node.kind === 'evidence'
        && /document[_\s-]?observation|source[_\s-]?reference|article[_\s-]?observation/i.test(String(metadata.objectType || ''));
      const subtype = String(metadata.objectType || metadata.inferredType || (node.kind === 'event' && source.sourceKind === 'feed_item' ? 'news_event' : node.kind));
      const computedCanonicalKey = canonicalWorldMemoryObjectKey({
        kind: node.kind,
        label: node.label,
        subtype,
        upstreamId,
        // The article URL identifies the event/evidence, not every person,
        // place, or concept mentioned by that article.
        externalId: strongIdentifier
          ? `${strongIdentifier[0]}:${String(strongIdentifier[1]).trim()}`
          : (node.kind === 'event' || node.kind === 'identifier' || urlAnchoredEvidence) && sourceUrl
            ? sourceUrl
            : null,
        coverageClusterId,
        context: identityScope === 'source'
          && ['entity', 'evidence', 'claim', 'hypothesis', 'contradiction', 'investigation_run', 'task'].includes(node.kind)
          && !strongIdentifier
          ? `source-observation:${source.id}`
            : null,
      });
      const object = this.upsertWorldMemoryObject({
        id: priorObject?.id,
        canonicalKey: priorObject?.canonical_key || computedCanonicalKey,
        kind: node.kind as WorldMemoryObjectKind,
        subtype,
        displayLabel: node.label,
        description: String(metadata.summary || metadata.reason || ''),
        aliases: Array.isArray(metadata.aliases) ? metadata.aliases.map(String) : [],
        metadata: {
          ...metadata,
          sourceKind: source.sourceKind,
          sourceApp: source.sourceApp,
          sourceTitle: source.title,
          provenanceSourceId: source.id,
        },
        projectId: source.projectId,
        datasetId: source.datasetId,
        sensitivity: source.sensitivity,
        confidence: Number(metadata.confidence ?? node.weight ?? 0.6),
      }, {
        sourceId: source.id,
        localReference: localObjectId,
        role: node.kind === 'event' ? 'reported_by' : 'mentioned_by',
        extractionMethod: upstreamId ? 'structured_projection' : 'graph_projection',
        provenance: { nodeId: node.id, nodeKey: node.nodeKey, localReference: localObjectId },
      });
      nodeObjectIds.set(node.nodeKey, object.id);
    }

    for (const edge of graph.edges) {
      const sourceObjectId = nodeObjectIds.get(edge.sourceNodeKey);
      const targetObjectId = nodeObjectIds.get(edge.targetNodeKey);
      if (!sourceObjectId || !targetObjectId || sourceObjectId === targetObjectId) continue;
      const sourceKind = nodeKinds.get(edge.sourceNodeKey);
      const targetKind = nodeKinds.get(edge.targetNodeKey);
      const relationType = normalizeWorldMemoryRelationType(edge.relation);
      const definition = getWorldMemoryRelationDefinition(relationType);
      const endpointValidation = sourceKind && targetKind
        ? validateWorldMemoryRelationEndpoints(relationType, sourceKind, targetKind)
        : { valid: true, reason: null };
      // Preserve unknown legacy links as explicitly provisional generic links;
      // known typed relations retain their ontology semantics.
      const materializedRelationType = definition && endpointValidation.valid ? relationType : 'linked_to';
      const materializedDefinition = getWorldMemoryRelationDefinition(materializedRelationType);
      const epistemicStatus = String(edge.metadata?.epistemicStatus || edge.metadata?.status || materializedDefinition?.defaultEpistemicStatus || 'asserted');
      const evidenceSpans = Array.isArray(edge.metadata?.evidenceSpans) ? edge.metadata.evidenceSpans.map(String).slice(0, 8) : [];
      this.upsertWorldMemoryRelation({
        sourceObjectId,
        targetObjectId,
        relationType: materializedRelationType,
        direction: materializedDefinition?.direction || 'directed',
        label: String(edge.metadata?.label || materializedRelationType.replace(/_/g, ' ')),
        description: String(edge.metadata?.reason || ''),
        confidence: edge.weight,
        status: edge.metadata?.status === 'verified' ? 'verified' : 'draft',
        evidence: [{
          sourceId: source.id,
          sourceTitle: source.title,
          edgeId: edge.id,
          text: String(edge.metadata?.reason || ''),
          method: edge.metadata?.evidenceMethod || (edge.metadata?.evidenceIds ? 'structured_evidence' : 'graph_projection'),
          evidenceIds: edge.metadata?.evidenceIds,
          evidenceSpans,
          evidenceCount: edge.metadata?.evidenceCount || 1,
          epistemicStatus,
          modality: edge.metadata?.modality,
          polarity: edge.metadata?.polarity,
        }],
        originSourceId: source.id,
        metadata: {
          ...(edge.metadata || {}),
          requestedRelationType: relationType,
          endpointValidation: endpointValidation.valid ? 'valid' : endpointValidation.reason,
          epistemicStatus,
          evidenceRequired: materializedDefinition?.evidenceRequired ?? true,
          temporalSemantics: materializedDefinition?.temporal || 'none',
          epistemicClass: materializedDefinition?.epistemicClass || 'assertion',
          cardinality: materializedDefinition?.cardinality || 'many_to_many',
          factualByDefault: materializedDefinition?.factualByDefault ?? true,
        },
      });
    }

    const replacedAt = nowIso();
    for (const relationId of previousRelationIds) {
      if (this.refreshWorldMemoryRelationEvidence(relationId)) continue;
      this.db.prepare(`
        UPDATE intel_world_memory_relations
        SET deleted_at = ?, deleted_reason = 'source_replaced', updated_at = ?, revision = revision + 1
        WHERE id = ? AND deleted_at IS NULL
      `).run(replacedAt, replacedAt, relationId);
    }

    for (const objectId of previousObjectIds) {
      const associationCount = Number((this.db.prepare('SELECT COUNT(*) AS value FROM intel_world_memory_object_sources WHERE object_id = ?').get(objectId) as any)?.value || 0);
      if (!associationCount) {
        this.db.prepare("UPDATE intel_world_memory_objects SET deleted_at = ?, deleted_reason = 'source_replaced', updated_at = ?, revision = revision + 1 WHERE id = ?")
          .run(replacedAt, replacedAt, objectId);
      }
    }
  }

  private persistWorldMemoryExtractionLayer(source: WorldMemorySource, input: WorldMemoryIngestRequest, combinedText: string) {
    const metadataPacket = source.metadata?.knowledgeExtraction;
    const parsedText = parseJson<Record<string, unknown>>(normalizeWorldMemoryText(input.text || combinedText), {});
    const metadataRecord = metadataPacket && typeof metadataPacket === 'object'
      ? metadataPacket as Record<string, unknown>
      : null;
    const metadataHasPayload = Boolean(metadataRecord && ['entities', 'events', 'connections', 'causalLinks', 'evidence']
      .some((key) => Array.isArray(metadataRecord[key])));
    const packet = metadataHasPayload ? metadataRecord! : parsedText;
    const schemaVersion = String(packet.schemaVersion || source.metadata?.knowledgeExtractionVersion || '');
    const entities = Array.isArray(packet.entities) ? packet.entities as Array<Record<string, unknown>> : [];
    const events = Array.isArray(packet.events) ? packet.events as Array<Record<string, unknown>> : [];
    const connections = Array.isArray(packet.connections) ? packet.connections as Array<Record<string, unknown>> : [];
    const causalLinks = Array.isArray(packet.causalLinks) ? packet.causalLinks as Array<Record<string, unknown>> : [];
    const evidence = Array.isArray(packet.evidence) ? packet.evidence as Array<Record<string, unknown>> : [];
    const hasStructuredExtraction = Boolean(schemaVersion && (entities.length || events.length || connections.length || causalLinks.length || evidence.length));

    // Re-ingestion replaces the source observation atomically; stale extractor
    // output must not survive a newer packet for the same stable source id.
    this.db.prepare('DELETE FROM intel_world_memory_extraction_runs WHERE source_id = ?').run(source.id);
    if (!hasStructuredExtraction) return;

    const at = source.updatedAt || nowIso();
    const extractionRunId = `wm_extract_${stableHash(`${source.id}|${schemaVersion}|${source.contentHash}`).slice(0, 24)}`;
    const observationId = `wm_observation_${stableHash(`${source.id}|${source.contentHash}`).slice(0, 24)}`;
    const packetSource = packet.source && typeof packet.source === 'object' ? packet.source as Record<string, unknown> : {};
    const classifiers = Array.isArray(packet.classifiers) ? packet.classifiers as Array<Record<string, unknown>> : [];
    const language = classifiers.find((item) => String(item.dimension || '').toLowerCase() === 'language')?.value;
    const extractor = String((packet.provenance as any)?.extractionMethod || source.metadata?.extractionMethod || 'structured_ingest');
    const modelRoute = String((packet.provenance as any)?.modelRoute || source.metadata?.modelRoute || '') || null;

    this.db.prepare(`
      INSERT INTO intel_world_memory_extraction_runs
      (id, source_id, schema_version, extractor, model_route, content_hash, status, metrics_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'succeeded', ?, ?, ?)
    `).run(extractionRunId, source.id, schemaVersion, extractor, modelRoute, source.contentHash, stringify({
      entities: entities.length,
      events: events.length,
      connections: connections.length,
      causalLinks: causalLinks.length,
      evidence: evidence.length,
    }), at, at);

    this.db.prepare(`
      INSERT INTO intel_world_memory_observations
      (id, source_id, extraction_run_id, observation_type, title, published_at, language, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      observationId,
      source.id,
      extractionRunId,
      String(packetSource.kind || source.sourceKind || 'source_observation'),
      String(packetSource.title || source.title),
      typeof packetSource.publishedAt === 'string' ? packetSource.publishedAt : null,
      typeof language === 'string' ? language : null,
      stringify({
        sourceRef: packetSource.id || source.id,
        url: packetSource.url || source.metadata?.url || null,
        publisher: packetSource.publisher || source.metadata?.source || null,
        classifiers,
        synopsisHash: packet.synopsis ? sha256(packet.synopsis) : null,
      }),
      at,
      at,
    );

    const mentionInsert = this.db.prepare(`
      INSERT INTO intel_world_memory_mentions
      (id, observation_id, extraction_run_id, local_ref, surface, normalized_surface, proposed_type, role,
       identifiers_json, aliases_json, classifiers_json, evidence_ids_json, extraction_confidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const entity of entities.slice(0, 240)) {
      const localRef = String(entity.id || entity.localRef || '');
      const surface = String(entity.name || entity.label || '').trim();
      if (!localRef || !surface) continue;
      mentionInsert.run(
        `wm_mention_${stableHash(`${observationId}|${localRef}`).slice(0, 24)}`,
        observationId,
        extractionRunId,
        localRef,
        surface.slice(0, 500),
        normalizeWorldMemoryText(surface).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 500),
        String(entity.type || 'other').slice(0, 80),
        String(entity.role || '').slice(0, 500) || null,
        stringify(entity.identifiers || {}),
        stringify(entity.aliases || []),
        stringify(entity.classifiers || []),
        stringify(entity.evidenceIds || entity.evidenceRefs || []),
        Math.max(0, Math.min(1, Number(entity.confidence ?? 0.5))),
        at,
        at,
      );
    }

    // Deterministic, bounded blocking creates review candidates without
    // silently merging ambiguous names. Strong identifiers dominate; an exact
    // normalized name/type match is only a candidate, never a probability or
    // an automatic identity decision.
    const currentMentions = this.db.prepare('SELECT * FROM intel_world_memory_mentions WHERE observation_id = ?').all(observationId) as any[];
    const candidateInsert = this.db.prepare(`
      INSERT OR IGNORE INTO intel_world_memory_identity_candidates
      (id, left_mention_id, right_mention_id, blocking_method, feature_json, candidate_score, score_model_version, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'review', ?, ?)
    `);
    const strongIdentifierSchemes = new Set(['wikidata', 'lei', 'registrationnumber', 'registration_number', 'domain', 'email', 'phone', 'url']);
    const identifierPairsForMention = (mention: any) => {
      const record = parseJson<Record<string, string> | Array<{ scheme: string; value: string }>>(mention.identifiers_json, {});
      return (Array.isArray(record)
        ? record.map((item) => [String(item.scheme || '').toLowerCase(), String(item.value || '').toLowerCase().trim()] as const)
        : Object.entries(record).map(([key, value]) => [key.toLowerCase(), String(value).toLowerCase().trim()] as const))
        .filter(([scheme, value]) => scheme && value);
    };
    const normalizedMentionAliases = (mention: any) => parseJson<string[]>(mention.aliases_json, [])
      .map((value) => normalizeWorldMemoryText(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    for (const mention of currentMentions) {
      const identifierPairs = identifierPairsForMention(mention);
      const hasStrongIdentifier = identifierPairs.some(([scheme]) => strongIdentifierSchemes.has(scheme));
      const surfaceVariants = Array.from(new Set([String(mention.normalized_surface || ''), ...normalizedMentionAliases(mention)].filter(Boolean)));
      const surfacePlaceholders = surfaceVariants.map(() => '?').join(',');
      // A person's name in another common romanization (Zelensky / Zelenskyy, F-259): an indexed exact lookup of a
      // bounded variant set. It only queues a review candidate, ranked below an exact name.
      const spellings = mention.proposed_type === 'person'
        ? nameSpellingVariants(String(mention.normalized_surface || '')).filter((variant) => !surfaceVariants.includes(variant))
        : [];
      const strongIdentifierConditions: string[] = [];
      const strongIdentifierParams: string[] = [];
      for (const [scheme, value] of identifierPairs) {
        if (!strongIdentifierSchemes.has(scheme)) continue;
        // Structured extractions use either an object ({domain: ...}) or an
        // array of {scheme,value} records. JSON1 keeps the blocking query
        // indexed by mention type while supporting both representations.
        strongIdentifierConditions.push(`
          EXISTS (
            SELECT 1 FROM json_each(candidate.identifiers_json) identifier
            WHERE lower(identifier.key) = ? AND lower(CAST(identifier.value AS TEXT)) = ?
          )
        `);
        strongIdentifierParams.push(scheme, value);
        strongIdentifierConditions.push(`
          EXISTS (
            SELECT 1 FROM json_each(
              CASE WHEN json_valid(candidate.identifiers_json) AND json_type(candidate.identifiers_json) = 'array'
                THEN candidate.identifiers_json ELSE '[]' END
            ) identifier
            WHERE lower(trim(CAST(json_extract(identifier.value, '$.scheme') AS TEXT))) = ?
              AND lower(trim(CAST(json_extract(identifier.value, '$.value') AS TEXT))) = ?
          )
        `);
        strongIdentifierParams.push(scheme, value);
      }
      const blockingClause = [
        `candidate.normalized_surface IN (${surfacePlaceholders})`,
        ...(spellings.length ? [`candidate.normalized_surface IN (${spellings.map(() => '?').join(',')})`] : []),
        `EXISTS (SELECT 1 FROM json_each(candidate.aliases_json) alias WHERE lower(trim(CAST(alias.value AS TEXT))) IN (${surfacePlaceholders}))`,
        ...(strongIdentifierConditions.length ? strongIdentifierConditions : []),
      ].join(' OR ');
      const candidates = this.db.prepare(`
        SELECT candidate.* FROM intel_world_memory_mentions candidate
        WHERE observation_id <> ? AND proposed_type = ? AND (${blockingClause})
        ORDER BY created_at DESC LIMIT 250
      `).all(observationId, mention.proposed_type, ...surfaceVariants, ...spellings, ...surfaceVariants, ...strongIdentifierParams) as any[];
      for (const candidate of candidates) {
        const candidatePairs = new Set(identifierPairsForMention(candidate).map(([scheme, value]) => `${scheme}:${value}`));
        const sharedIdentifiers = identifierPairs
          .map(([scheme, value]) => `${scheme}:${value}`)
          .filter((value) => candidatePairs.has(value));
        const candidateSurface = String(candidate.normalized_surface || '').trim();
        const candidateAliases = normalizedMentionAliases(candidate);
        const nameMatch = candidateSurface === String(mention.normalized_surface || '')
          || surfaceVariants.includes(candidateSurface)
          || candidateAliases.some((alias) => surfaceVariants.includes(alias));
        const strongIdentifierMatch = hasStrongIdentifier
          && sharedIdentifiers.some((value) => strongIdentifierSchemes.has(value.split(':', 1)[0]));
        const spellingMatch = !nameMatch && spellings.includes(candidateSurface) && sameNameSpelling(String(mention.normalized_surface || ''), candidateSurface);
        if (!nameMatch && !strongIdentifierMatch && !spellingMatch) continue;
        const score = strongIdentifierMatch ? 0.99 : nameMatch && mention.proposed_type === 'other' ? 0.5 : nameMatch && candidateAliases.length ? 0.72 : nameMatch ? 0.62 : 0.55;
        const [leftId, rightId] = [String(mention.id), String(candidate.id)].sort();
        const method = strongIdentifierMatch
          ? 'strong_identifier'
          : spellingMatch
            ? 'spelling_variant_and_type'
            : nameMatch && candidateSurface !== String(mention.normalized_surface || '')
              ? 'alias_and_type'
              : 'exact_normalized_name_and_type';
        candidateInsert.run(
          `wm_identity_candidate_${stableHash(`${leftId}|${rightId}|${method}`).slice(0, 24)}`,
          leftId,
          rightId,
          method,
          stringify({
            exactNormalizedName: candidateSurface === String(mention.normalized_surface || ''),
            aliasMatch: nameMatch && candidateSurface !== String(mention.normalized_surface || ''),
            ...(spellingMatch ? { spellingVariant: true } : {}),
            compatibleType: true,
            sharedIdentifiers,
            scoreMeaning: 'candidate-ranking-score-not-calibrated-probability',
          }),
          score,
          method === 'spelling_variant_and_type' ? 'spelling-variant-v1' : 'deterministic-blocking-v1',
          at,
          at,
        );
      }
    }

    const evidenceById = new Map(evidence.map((item) => [String(item.id || item.localRef || ''), item]));
    const assertionInsert = this.db.prepare(`
      INSERT INTO intel_world_memory_assertions
      (id, observation_id, extraction_run_id, assertion_type, subject_ref, predicate, object_ref,
       polarity, modality, valid_from, valid_to, confidence, review_status, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const assertionEvidenceInsert = this.db.prepare(`
      INSERT OR REPLACE INTO intel_world_memory_assertion_evidence
      (assertion_id, evidence_ref, source_field, start_offset, end_offset, quote_hash, verified, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const addAssertion = (value: {
      idSeed: string;
      type: string;
      subject: string;
      predicate: string;
      object: string;
      confidence?: unknown;
      polarity?: unknown;
      modality?: unknown;
      validFrom?: unknown;
      validTo?: unknown;
      evidenceIds?: unknown;
      payload?: Record<string, unknown>;
    }) => {
      if (!value.subject || !value.predicate || !value.object) return;
      const assertionId = `wm_assert_${stableHash(`${observationId}|${value.idSeed}`).slice(0, 24)}`;
      const evidenceIds = Array.isArray(value.evidenceIds) ? value.evidenceIds.map(String).slice(0, 24) : [];
      assertionInsert.run(
        assertionId,
        observationId,
        extractionRunId,
        value.type,
        value.subject,
        normalizeWorldMemoryRelationType(value.predicate),
        value.object,
        value.polarity == null ? null : String(value.polarity),
        value.modality == null ? null : String(value.modality),
        value.validFrom == null ? null : String(value.validFrom),
        value.validTo == null ? null : String(value.validTo),
        Math.max(0, Math.min(1, Number(value.confidence ?? 0.5))),
        'unreviewed',
        stringify(value.payload || {}),
        at,
        at,
      );
      for (const evidenceId of evidenceIds) {
        const item = evidenceById.get(evidenceId);
        if (!item) continue;
        assertionEvidenceInsert.run(
          assertionId,
          evidenceId,
          String(item.sourceField || 'body'),
          Number.isFinite(Number(item.start)) ? Number(item.start) : null,
          Number.isFinite(Number(item.end)) ? Number(item.end) : null,
          sha256(String(item.quote || '')),
          item.verified === true ? 1 : 0,
          at,
        );
      }
    };

    for (const event of events.slice(0, 180)) {
      const eventRef = String(event.id || event.localRef || '');
      if (!eventRef) continue;
      addAssertion({
        idSeed: `event|${eventRef}`,
        type: 'event_claim',
        subject: String(packetSource.id || source.id),
        predicate: 'reports_on',
        object: eventRef,
        confidence: event.confidence,
        modality: event.status,
        validFrom: event.time,
        evidenceIds: event.evidenceIds || event.evidenceRefs,
        payload: {
          label: event.label,
          description: event.description,
          participants: event.participants || event.participantRefs || [],
          locationEntityIds: event.locationEntityIds || event.locationRefs || [],
          classifiers: event.classifiers || [],
        },
      });
    }
    for (const connection of connections.slice(0, 360)) {
      const subject = String(connection.sourceId || connection.sourceRef || '');
      const object = String(connection.targetId || connection.targetRef || '');
      const predicate = String(connection.predicate || 'linked_to');
      addAssertion({
        idSeed: `relation|${connection.id || `${subject}|${predicate}|${object}`}`,
        type: 'relation_claim',
        subject,
        predicate,
        object,
        confidence: connection.confidence,
        polarity: connection.polarity,
        modality: connection.modality || 'asserted',
        validFrom: connection.validFrom,
        validTo: connection.validTo,
        evidenceIds: connection.evidenceIds || connection.evidenceRefs,
        payload: { context: connection.context, direction: connection.direction },
      });
    }
    for (const causal of causalLinks.slice(0, 180)) {
      const subject = String(causal.causeEventId || causal.causeEventRef || '');
      const object = String(causal.effectEventId || causal.effectEventRef || '');
      const predicate = String(causal.relationType || 'contributes_to');
      addAssertion({
        idSeed: `causal|${causal.id || `${subject}|${predicate}|${object}`}`,
        type: 'causal_claim',
        subject,
        predicate,
        object,
        confidence: causal.confidence,
        modality: causal.status || causal.modality || 'asserted',
        evidenceIds: causal.evidenceIds || causal.evidenceRefs,
        payload: {
          mechanism: causal.mechanism,
          alternativeCauses: causal.alternativeCauses || [],
          confounders: causal.confounders || [],
        },
      });
    }
  }

  getWorldMemorySourceIntelligence(sourceId: string) {
    if(this.legacyDossierSourceId(sourceId))return null;
    const source = this.db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE s.id = ? AND s.deleted_at IS NULL AND ${linkedSituationAlertCurrentSql('s','source')}`).get(sourceId);
    if (!source) return null;
    const extractionRuns = this.db.prepare('SELECT * FROM intel_world_memory_extraction_runs WHERE source_id = ? ORDER BY created_at DESC').all(sourceId) as any[];
    const observations = this.db.prepare('SELECT * FROM intel_world_memory_observations WHERE source_id = ? ORDER BY created_at DESC').all(sourceId) as any[];
    const observationIds = observations.map((row) => String(row.id));
    if (!observationIds.length) return { extractionRuns, observations: [], mentions: [], assertions: [], evidence: [], identityCandidates: [] };
    const placeholders = observationIds.map(() => '?').join(',');
    const mentions = this.db.prepare(`SELECT * FROM intel_world_memory_mentions WHERE observation_id IN (${placeholders}) ORDER BY created_at`).all(...observationIds) as any[];
    const assertions = this.db.prepare(`SELECT * FROM intel_world_memory_assertions WHERE observation_id IN (${placeholders}) ORDER BY created_at`).all(...observationIds) as any[];
    const assertionIds = assertions.map((row) => String(row.id));
    const evidenceRows = assertionIds.length
      ? this.db.prepare(`SELECT * FROM intel_world_memory_assertion_evidence WHERE assertion_id IN (${assertionIds.map(() => '?').join(',')}) ORDER BY created_at`).all(...assertionIds) as any[]
      : [];
    const mentionIds = mentions.map((row) => String(row.id));
    const identityCandidates = mentionIds.length
      ? this.db.prepare(`SELECT * FROM intel_world_memory_identity_candidates WHERE left_mention_id IN (${mentionIds.map(() => '?').join(',')}) OR right_mention_id IN (${mentionIds.map(() => '?').join(',')}) ORDER BY candidate_score DESC`).all(...mentionIds, ...mentionIds) as any[]
      : [];
    return { extractionRuns, observations, mentions, assertions, evidence: evidenceRows, identityCandidates };
  }

  private findWorldMemoryObjectForCandidateMention(sourceId: string, localReference: string) {
    const reference = String(localReference || '').trim();
    if (!sourceId || !reference) return null;
    const rows = this.db.prepare(`
      SELECT object.id
      FROM intel_world_memory_object_sources object_source INDEXED BY idx_world_memory_object_sources_source
      CROSS JOIN intel_world_memory_objects object INDEXED BY sqlite_autoindex_intel_world_memory_objects_1 ON object.id = object_source.object_id
      JOIN intel_world_memory_sources receipt ON receipt.id = object_source.source_id
      WHERE object_source.source_id = ? AND object.deleted_at IS NULL AND receipt.deleted_at IS NULL
        AND ${linkedSituationAlertCurrentSql('receipt','source')}
        AND (
          object_source.local_reference = ?
          OR EXISTS (
            SELECT 1 FROM json_each(COALESCE(object_source.local_references_json, '[]')) local_reference
            WHERE CAST(local_reference.value AS TEXT) = ?
          )
          OR json_extract(object.metadata_json, '$.objectId') = ?
        )
    `).all(sourceId, reference, reference, reference) as any[];
    const uniqueRows = new Map(rows.map((row) => [String(row.id), row]));
    if (uniqueRows.size > 1) {
      throw Object.assign(new Error('An identity candidate maps to multiple active canonical objects.'), { statusCode: 409 });
    }
    const row = uniqueRows.values().next().value as any;
    if (!row) return null;
    const resolved = this.resolveWorldMemoryObjectIdentity({ objectId: row.id });
    if (!resolved) return null;
    // A pair needs the surviving identity, not the number of times it was
    // mentioned. Recounting every receipt twice per side held up the queue.
    const targetRow = this.db.prepare(`
      SELECT o.* FROM intel_world_memory_objects o WHERE o.id = ? AND o.deleted_at IS NULL
        AND ${worldMemoryObjectSourceLivenessSql('o')} AND ${linkedSituationAlertCurrentSql('o','object')}
    `).get(resolved.objectId) as any;
    return targetRow ? this.worldObjectFromRow(targetRow) : null;
  }

  private worldMemoryIdentityCandidateFromRow(row: any): WorldMemoryIdentityCandidate | null {
    const left = this.findWorldMemoryObjectForCandidateMention(String(row.left_source_id), String(row.left_local_ref));
    const right = this.findWorldMemoryObjectForCandidateMention(String(row.right_source_id), String(row.right_local_ref));
    if (!left || !right || (left.id === right.id && String(row.status) !== 'merged')) return null;
    // A Keep separate decision (including an undone merge) is lasting: the pair leaves the review queue
    // and new mentions of the same two records do not re-open it.
    if (String(row.status) === 'review' && this.db.prepare('SELECT 1 FROM intel_world_memory_identity_exclusions WHERE left_id = ? AND right_id = ?').get(...[left.id, right.id].sort())) return null;
    return {
      id: String(row.id),
      leftObjectId: left.id,
      rightObjectId: right.id,
      leftLabel: left.displayLabel || String(row.left_label),
      rightLabel: right.displayLabel || String(row.right_label),
      leftType: left.kind || String(row.left_type),
      rightType: right.kind || String(row.right_type),
      leftCanonicalKey: left.canonicalKey,
      rightCanonicalKey: right.canonicalKey,
      leftRevision: left.revision,
      rightRevision: right.revision,
      blockingMethod: String(row.blocking_method),
      features: parseJson<Record<string, unknown>>(row.feature_json, {}),
      candidateScore: Math.max(0, Math.min(1, Number(row.candidate_score || 0))),
      scoreModelVersion: String(row.score_model_version),
      status: String(row.status),
      calibratedProbability: false,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private worldMemoryIdentityCandidateRow(candidateId: string) {
    return this.db.prepare(`
      SELECT
        candidate.*,
        left_mention.local_ref AS left_local_ref,
        left_mention.surface AS left_label,
        left_mention.proposed_type AS left_type,
        left_observation.source_id AS left_source_id,
        right_mention.local_ref AS right_local_ref,
        right_mention.surface AS right_label,
        right_mention.proposed_type AS right_type,
        right_observation.source_id AS right_source_id
      FROM intel_world_memory_identity_candidates candidate
      JOIN intel_world_memory_mentions left_mention ON left_mention.id = candidate.left_mention_id
      JOIN intel_world_memory_mentions right_mention ON right_mention.id = candidate.right_mention_id
      JOIN intel_world_memory_observations left_observation ON left_observation.id = left_mention.observation_id
      JOIN intel_world_memory_observations right_observation ON right_observation.id = right_mention.observation_id
      WHERE candidate.id = ?
      LIMIT 1
    `).get(candidateId) as any;
  }

  getWorldMemoryIdentityCandidatePage(input: IdentityCandidatePageInput = {}): WorldMemoryIdentityCandidatePage {
    return readWorldMemoryIdentityCandidates({db:this.db,candidateFromRow:row=>this.worldMemoryIdentityCandidateFromRow(row)},input);
  }

  /** Ranked lexical record candidates for the unified search (FTS5 index from migration 61). */
  lexicalRecordSearch(query: string, options: { limit: number; kinds?: string[] }) { return lexicalRecordSearch(this.db, query, options); }
  spellingVariants(query: string) { return spellingVariants(this.db, query); }

  /** Review-only object-level identity candidates (read-time projection; see objectIdentityCandidates). */
  getWorldMemoryObjectIdentityCandidates(limit = 100) { return this.keepIdentitySuggestions(this.readWorldMemoryObjectIdentityCandidates(limit), this.getWorldMemoryGraphRevision()); }
  /** The read alone, for the background reader: it goes over every person, organization and article. */
  readWorldMemoryObjectIdentityCandidates(limit = 100) { return readObjectIdentityCandidates(this.db, limit); }
  keepIdentitySuggestions(rows: ReturnType<typeof readObjectIdentityCandidates>, revision: number) { this.identitySuggestionCache = { at: Date.now(), revision, rows }; return rows; }
  /** The last Possible duplicates read, for record views; reused while the graph is unchanged, never recomputed here. */
  private identitySuggestionCache: { at: number; revision: number; rows: ReturnType<typeof readObjectIdentityCandidates> } | null = null;
  openIdentitySuggestions(objectId: string) {
    const cache = this.identitySuggestionCache;
    if (!cache || cache.revision !== this.getWorldMemoryGraphRevision()) return [];
    return cache.rows.filter((row) => row.leftObjectId === objectId || row.rightObjectId === objectId).slice(0, 10)
      .map((row) => ({ otherId: row.leftObjectId === objectId ? row.rightObjectId : row.leftObjectId, at: row.createdAt, score: row.candidateScore }));
  }

  listWorldMemoryIdentityCandidates(input: { status?: string; limit?: number } = {}) {
    return this.getWorldMemoryIdentityCandidatePage(input).candidates;
  }

  mergeWorldMemoryIdentityCandidate(candidateId: string, input: { actor?: string; reason?: string } = {}) {
    const normalizedId = String(candidateId || '').trim();
    if (!normalizedId) throw Object.assign(new Error('Identity candidate id is required.'), { statusCode: 400 });
    return this.db.transaction(() => {
      const candidateRow = this.worldMemoryIdentityCandidateRow(normalizedId);
      if (!candidateRow) throw Object.assign(new Error('Identity candidate not found.'), { statusCode: 404 });
      if (candidateRow.status === 'rejected') {
        throw Object.assign(new Error('A rejected identity candidate cannot be merged.'), { statusCode: 409 });
      }
      if (candidateRow.status === 'merged') {
        const prior = this.db.prepare(`
          SELECT * FROM intel_world_memory_object_merges
          WHERE json_extract(report_json, '$.candidateId') = ?
          ORDER BY created_at DESC LIMIT 1
        `).get(normalizedId) as any;
        if (!prior) throw Object.assign(new Error('The identity candidate is marked merged without an authoritative merge record.'), { statusCode: 409 });
        return { ...this.worldMemoryMergeResultFromAudit(prior), candidate: { id: normalizedId, status: 'merged', updatedAt: String(candidateRow.updated_at) } };
      }
      const candidate = this.worldMemoryIdentityCandidateFromRow(candidateRow);
      if (!candidate) throw Object.assign(new Error('Identity candidate objects are no longer both active and addressable.'), { statusCode: 409 });
      const merge = this.mergeWorldMemoryObjectsInTransaction({
        primaryObjectId: candidate.leftObjectId,
        secondaryObjectId: candidate.rightObjectId,
        actor: input.actor || 'operator',
        reason: input.reason || 'identity_candidate_approval',
        candidateId: normalizedId,
      });
      const at = nowIso();
      this.db.prepare(`
        UPDATE intel_world_memory_identity_candidates
        SET status = 'merged', updated_at = ?
        WHERE id = ? AND status = 'review'
      `).run(at, normalizedId);
      return { ...merge, candidate: { id: normalizedId, status: 'merged', updatedAt: at } };
    })();
  }

  reviewWorldMemoryIdentityCandidate(candidateId: string, status: 'review' | 'rejected' | 'merged') {
    const existing = this.db.prepare('SELECT status FROM intel_world_memory_identity_candidates WHERE id = ?').get(candidateId) as any;
    if (!existing) throw Object.assign(new Error('Identity candidate not found.'), { statusCode: 404 });
    if (status === 'merged') {
      throw Object.assign(new Error('Identity candidates must be merged through the atomic merge endpoint.'), { statusCode: 409 });
    }
    if (String(existing.status) === 'merged') {
      throw Object.assign(new Error('A merged identity candidate cannot be reopened or rejected.'), { statusCode: 409 });
    }
    if (String(existing.status) === 'rejected' && status === 'review') {
      throw Object.assign(new Error('A rejected identity candidate cannot be reopened.'), { statusCode: 409 });
    }
    if (String(existing.status) === status) return { id: candidateId, status, updatedAt: nowIso() };
    if(status==='rejected'){
      const row=this.worldMemoryIdentityCandidateRow(candidateId),candidate=row&&this.worldMemoryIdentityCandidateFromRow(row);
      if(candidate)this.keepWorldMemoryEntitiesSeparate(candidate.leftObjectId,candidate.rightObjectId,'identity_candidate_rejected');
    }
    const at = nowIso();
    this.db.prepare(`
      UPDATE intel_world_memory_identity_candidates
      SET status = ?, updated_at = ?
      WHERE id = ? AND status = 'review'
    `).run(status, at, candidateId);
    return { id: candidateId, status, updatedAt: at };
  }

  private worldMemoryIngestResultForSource(sourceId: string): WorldMemoryIngestResult | null {
    const sourceRow = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as any;
    if (!sourceRow) return null;
    const chunks = (this.db.prepare(`
      SELECT * FROM intel_world_memory_chunks
      WHERE source_id = ?
      ORDER BY chunk_index ASC
    `).all(sourceId) as any[]).map((row) => this.worldChunkFromRow(row, false));
    // Same order as the former SQL reads (BINARY collation compares like JavaScript's < on these strings).
    const graph = readSourceGraphs(this.db, [sourceId]).get(sourceId) || { nodes: [], edges: [] };
    const nodes = [...graph.nodes].sort((a, b) => byText(a.kind, b.kind) || byText(a.label, b.label)).map((row) => this.worldNodeFromRow(row));
    const edges = [...graph.edges].sort((a, b) => byText(a.relation, b.relation) || byText(a.source_node_key, b.source_node_key) || byText(a.target_node_key, b.target_node_key))
      .map((row) => this.worldEdgeFromRow(row));
    return {
      source: this.worldSourceFromRow(sourceRow),
      chunks,
      nodes,
      edges,
      vectorIndexed: this.worldMemoryVectorStatus.sqliteVecAvailable
        && chunks.some((chunk) => chunk.vectorRowid != null),
    };
  }

  private worldMemoryIngressReceiptFromRow(row: any): WorldMemoryIngressReceipt {
    const rawOutcome = String(row.outcome || '');
    const allowedOutcomes: WorldMemoryIngressOutcome[] = [
      'created', 'reused', 'updated', 'stale', 'rejected', 'retryable', 'failed', 'revoked', 'superseded',
    ];
    const outcome = allowedOutcomes.includes(rawOutcome as WorldMemoryIngressOutcome)
      ? rawOutcome as WorldMemoryIngressOutcome
      : row.status === 'failed' ? 'failed' : 'created';
    const sourceIds = parseJson<string[]>(row.source_ids_json, []);
    const sourceRevisionNumber = row.source_revision_number == null
      ? null
      : Number(row.source_revision_number);
    return {
      id: String(row.id),
      idempotencyKey: String(row.idempotency_key),
      contentHash: String(row.content_hash),
      deliveryKey: row.delivery_key ? String(row.delivery_key) : null,
      sourceId: row.source_id ? String(row.source_id) : sourceIds[0] || null,
      contentRevision: row.content_revision ? String(row.content_revision) : null,
      policyRevision: row.policy_revision ? String(row.policy_revision) : null,
      sourceRevision: row.source_revision ? String(row.source_revision) : null,
      sourceRevisionNumber: Number.isSafeInteger(sourceRevisionNumber) ? sourceRevisionNumber : null,
      generation: Number.isSafeInteger(Number(row.generation)) ? Number(row.generation) : 0,
      outcome,
      attemptCount: Number.isSafeInteger(Number(row.attempt_count)) ? Number(row.attempt_count) : 0,
      producerId: String(row.producer_id),
      originClass: String(row.origin_class) as WorldMemoryIngressReceipt['originClass'],
      projectionPolicy: String(row.projection_policy) as WorldMemoryIngressReceipt['projectionPolicy'],
      status: String(row.status) as WorldMemoryIngressReceipt['status'],
      sourceIds,
      effectCounts: parseJson<WorldMemoryWriteEffectCounts>(row.effect_counts_json, { sources: 0, candidateObjects: 0, candidateRelations: 0 }),
      error: parseJson<Record<string, unknown> | null>(row.error_json, null),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  /** What one ingress wrote, for its effect budget. It used to count the three whole tables before and after every
   * packet: about 250 ms warm and 1.5 s or more from cold pages, on the main thread, for each saved article (profiled on a
   * copy of the operator store, 29 Nov 2026). New rows always get a higher rowid, so the rows past the marks are the
   * ingress's own; the packet's source, if it had been withdrawn and is live again, is added by the caller. */
  private worldMemoryWriteMarks(): Record<'sources' | 'objects' | 'relations', number> {
    const last = (table: string) => Number((this.db.prepare(`SELECT MAX(rowid) AS value FROM ${table}`).get() as any)?.value || 0);
    return { sources: last('intel_world_memory_sources'), objects: last('intel_world_memory_objects'), relations: last('intel_world_memory_relations') };
  }

  private worldMemoryEffectsSince(marks: Record<'sources' | 'objects' | 'relations', number>, restoredSources: number): WorldMemoryWriteEffectCounts {
    const added = (table: string, after: number) => Number((this.db.prepare(`SELECT COUNT(*) AS value FROM ${table} NOT INDEXED WHERE rowid > ? AND deleted_at IS NULL`).get(after) as any)?.value || 0);
    return {
      sources: added('intel_world_memory_sources', marks.sources) + restoredSources,
      candidateObjects: added('intel_world_memory_objects', marks.objects),
      candidateRelations: added('intel_world_memory_relations', marks.relations),
    };
  }

  getWorldMemoryIngressReceipt(idempotencyKey: string) {
    const row = this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE idempotency_key = ?').get(idempotencyKey) as any;
    return row ? this.worldMemoryIngressReceiptFromRow(row) : null;
  }

  ingestWorldMemoryEnvelopeV2(
    envelope: WorldMemoryIngressEnvelopeV2,
    options: { clientSubmission?: boolean; checkedWorldView?: boolean; checkedMapPicture?: boolean; checkedPersonalList?: boolean; checkedAlertCapture?: boolean } = {},
  ): WorldMemoryIngressResponseV2 {
    if((envelope as {legacyDossierArchive?:unknown}).legacyDossierArchive!==undefined)
      throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
    const checked = this.verifyIngress(envelope,options.clientSubmission !== false);
    if (options.clientSubmission !== false && reservedFile(checked.packet))
      throw Object.assign(Error('Save this file through the Files adapter.'),{statusCode:409});
    this.checkCaptureOwner(checked.packet,options);
    return this.writeVerifiedIngress(envelope,checked);
  }

  private checkCaptureOwner(packet: WorldMemoryIngestRequest & {id:string}, options: { clientSubmission?: boolean; checkedWorldView?: boolean; checkedMapPicture?: boolean; checkedPersonalList?: boolean; checkedAlertCapture?: boolean; checkedLibraryCapture?: boolean; checkedPredictionPrice?: boolean }) {
    // The trusted standalone-original indexer owns this namespace. A
    // renderer must not substitute a different file or grant.
    if((packet.id.startsWith('wm_original:')||packet.scopeKey?.startsWith('retained-original:'))&&options!==registerOriginal)
      throw Object.assign(Error('Retain this original through Unified Files.'),{statusCode:409});
    if(options!==registerDossierArchive&&(isLegacyDossierSource(packet)||this.legacyDossierSourceId(packet.id)))
      throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
    if(!options.checkedPredictionPrice&&(packet.id.startsWith('wm_app_data_predictions_price-history-')||
        packet.metadata?.predictionPriceOwnerVersion!==undefined||
        packet.sourceApp==='predictions'&&packet.metadata?.type==='price_history'))
      throw Object.assign(Error('Keep this calculation through the Predictions price history owner.'),{statusCode:409});
    if(!options.checkedLibraryCapture&&(packet.id.startsWith('wm_app_data_files_report-studio-')||
        packet.scopeKey?.startsWith('report-studio-report:')||packet.metadata?.studioWriteBasis!==undefined))
      throw Object.assign(Error('Save this report through the Report Studio owner.'),{statusCode:409});
    if(!options.checkedLibraryCapture&&(packet.sourceApp==='notepad-notes'||packet.id.startsWith('wm_app_data_notepad-notes_')))
      guardNotepadCapture(this.db,packet,this.getWorldMemorySourceById(packet.id),false);
    if(!options.checkedLibraryCapture&&reservedLensFinding(packet))
      throw Object.assign(Error('Use Lens to save this finding.'),{statusCode:409});
    if (packet.id === legacyPortfolioView || packet.sourceKind==='market_context' && packet.metadata?.view==='portfolio')
      throw Object.assign(Error('Personal positions are saved in Stock Desk lists.'), {statusCode:409});
    if ((personalLists.has(packet.id) || (packet.sourceApp === 'stock-desk-lists' &&
      (packet.metadata?.type === 'stock-holdings' || packet.metadata?.type === 'stock-paper-account' || packet.metadata?.type === 'stock-chart-drawings'))) && !options.checkedPersonalList)
      throw Object.assign(Error('Save this personal list through Stock Desk.'), {statusCode:409});
    if ((packet.id.startsWith('wm_app_data_world-map-captures_') || packet.sourceApp === 'world-map-captures')
        && !options.checkedMapPicture) {
      throw Object.assign(Error('Save this picture through the World Map capture adapter.'), { statusCode: 409 });
    }
    if (packet.id.startsWith('wm_app_data_world-map-views_') && !options.checkedWorldView) {
      throw Object.assign(Error('Save this World Map view through the saved-view adapter.'), { statusCode: 409 });
    }
    if (packet.sourceApp==='alerts' && packet.sourceKind==='app_data' && !options.checkedAlertCapture) {
      throw Object.assign(Error('Save alerts through the Alerts adapter.'),{statusCode:409});
    }
  }

  // Authenticate the supplied identity before any host policy or generation
  // adjustment, including the unchanged-copy path that does not write chunks.
  private verifyIngress(envelope:WorldMemoryIngressEnvelopeV2, clientSubmission=true) {
    if (envelope.schemaVersion !== 2) throw Object.assign(new Error('World Memory ingress schemaVersion must be 2.'), { statusCode: 400 });
    const idempotencyKey = String(envelope.idempotencyKey || '').trim();
    if (!idempotencyKey || idempotencyKey.length > 180) throw Object.assign(new Error('A bounded idempotencyKey is required.'), { statusCode: 400 });
    const producerPolicy = !clientSubmission
      ? getWorldMemoryProducerPolicy(envelope.producerId)
      : assertWorldMemoryProducerMaySubmitFromClient(envelope.producerId);
    if (envelope.originClass !== producerPolicy.originClass) {
      throw Object.assign(new Error('Client originClass does not match the registered producer authority.'), { statusCode: 403 });
    }
    const projectionPolicy = resolveWorldMemoryProjectionPolicy(producerPolicy.projectionPolicy, envelope.requestedProjectionPolicy);
    const packet = {
      ...envelope.packet,
      id: deriveWorldMemorySourceId(envelope.packet),
    };
    const suppliedDelivery = envelope.delivery;
    if (suppliedDelivery && suppliedDelivery.schemaVersion !== 1) {
      throw Object.assign(new Error('World Memory delivery identity schemaVersion is unsupported.'), { statusCode: 400 });
    }
    const delivery = createWorldMemoryDeliveryIdentity(packet, {
      producerId: producerPolicy.producerId,
      originClass: producerPolicy.originClass,
      projectionPolicy,
      sourceRevision: suppliedDelivery?.sourceRevision,
      sourceRevisionNumber: suppliedDelivery?.sourceRevisionNumber,
      generation: suppliedDelivery?.generation,
    });
    if (suppliedDelivery) {
      const mismatches = [
        ['sourceId', suppliedDelivery.sourceId, delivery.sourceId],
        ['contentRevision', suppliedDelivery.contentRevision, delivery.contentRevision],
        ['policyRevision', suppliedDelivery.policyRevision, delivery.policyRevision],
        ['producerId', suppliedDelivery.producerId, delivery.producerId],
        ['originClass', suppliedDelivery.originClass, delivery.originClass],
        ['projectionPolicy', suppliedDelivery.projectionPolicy, delivery.projectionPolicy],
        ['sourceRevision', suppliedDelivery.sourceRevision || null, delivery.sourceRevision || null],
        ['sourceRevisionNumber', suppliedDelivery.sourceRevisionNumber ?? null, delivery.sourceRevisionNumber ?? null],
        ['generation', suppliedDelivery.generation, delivery.generation],
        ['deliveryKey', suppliedDelivery.deliveryKey, delivery.deliveryKey],
      ].filter(([, supplied, expected]) => supplied !== expected);
      if (mismatches.length) {
        throw Object.assign(new Error(`World Memory delivery identity does not match the server-derived identity (${mismatches[0]?.[0] || 'unknown field'}).`), { statusCode: 409 });
      }
    }
    return {packet,idempotencyKey,producerPolicy,projectionPolicy,delivery};
  }

  private writeVerifiedIngress(envelope:WorldMemoryIngressEnvelopeV2,
    checked:ReturnType<IntelRuntimeStore['verifyIngress']>): WorldMemoryIngressResponseV2 {
    const {packet,idempotencyKey,producerPolicy,projectionPolicy,delivery} = checked;
    const contentHash = delivery.contentRevision;
    const legacyContentHash = sha256({ packet: envelope.packet, producerId: producerPolicy.producerId, originClass: producerPolicy.originClass, projectionPolicy });
    let receiptId: string | null = null;
    let claimedReceipt = false;
    let claimedAttemptCount = 0;
    const processingToken = id('wm_claim');
    let claimBaseline: {
      id: string;
      status: string;
      attemptCount: number;
      processingToken: string | null;
    } | null = null;
    const isRecentProcessing = (row: any) => {
      const updatedAt = Date.parse(String(row.updated_at || ''));
      return Number.isFinite(updatedAt) && Date.now() - updatedAt < WORLD_MEMORY_INGRESS_PROCESSING_LEASE_MS;
    };
    const findReceipt = () => {
      const byIdempotency = this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE idempotency_key = ?').get(idempotencyKey) as any;
      const byDelivery = this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE delivery_key = ?').get(delivery.deliveryKey) as any;
      if (byIdempotency && byDelivery && byIdempotency.id !== byDelivery.id) {
        throw Object.assign(new Error('World Memory idempotency and delivery identities point to different receipts.'), { statusCode: 409 });
      }
      return byIdempotency || byDelivery;
    };
    const assertReceiptIdentity = (row: any) => {
      if (row.delivery_key) {
        if (String(row.delivery_key) !== delivery.deliveryKey
          || String(row.content_revision || '') !== delivery.contentRevision
          || String(row.policy_revision || '') !== delivery.policyRevision
          || String(row.source_id || '') !== delivery.sourceId
          || Number(row.generation || 0) !== delivery.generation
          || (row.source_revision || null) !== (delivery.sourceRevision || null)
          || (row.source_revision_number == null ? null : Number(row.source_revision_number)) !== (delivery.sourceRevisionNumber ?? null)) {
          throw Object.assign(new Error('Idempotency key was already used for different World Memory content or revision.'), { statusCode: 409 });
        }
        return;
      }
      // Receipts written before v45 have only the old envelope hash. Accept
      // the exact legacy replay and upgrade its durable identity in place.
      if (row.content_hash && row.content_hash !== contentHash && row.content_hash !== legacyContentHash) {
        throw Object.assign(new Error('Idempotency key was already used for different World Memory content.'), { statusCode: 409 });
      }
    };
    try {
      const response = this.db.transaction(() => {
        const at = nowIso();
        let existing = findReceipt();
        const handleExisting = (row: any): WorldMemoryIngressResponseV2 | undefined => {
          assertReceiptIdentity(row);
          receiptId = String(row.id);
          if (row.status === 'completed') {
            const sourceId = String(row.source_id || parseJson<string[]>(row.source_ids_json, [])[0] || '');
            const lifecycle = this.db.prepare('SELECT * FROM intel_world_memory_source_lifecycle WHERE source_id = ?').get(sourceId) as any;
            const revoked = lifecycle?.state === 'deleted' && Number(lifecycle.generation || 0) >= Number(row.generation || 0);
            const priorOutcome = String(row.outcome || '');
            const superseded = !revoked
              && priorOutcome !== 'stale'
              && lifecycle
              && (String(lifecycle.content_revision || '') !== String(row.content_revision || '')
                || String(lifecycle.policy_revision || '') !== String(row.policy_revision || '')
                || Number(lifecycle.generation || 0) > Number(row.generation || 0)
                || (lifecycle.source_revision_number != null && row.source_revision_number != null
                  && Number(lifecycle.source_revision_number) > Number(row.source_revision_number)));
            const result = revoked || superseded || priorOutcome === 'stale'
              ? undefined
              : this.worldMemoryIngestResultForSource(sourceId) || undefined;
            return {
              replayed: true,
              outcome: revoked ? 'revoked' : superseded ? 'superseded' : priorOutcome === 'stale' ? 'stale' : 'reused',
              receipt: this.worldMemoryIngressReceiptFromRow(row),
              ...(result ? { result } : {}),
            };
          }
          if (row.status === 'processing' && isRecentProcessing(row)) {
            return { replayed: true, receipt: this.worldMemoryIngressReceiptFromRow(row) };
          }
          const attemptCount = Math.max(0, Number(row.attempt_count || 0)) + 1;
          claimBaseline = {
            id: String(row.id),
            status: String(row.status),
            attemptCount: Math.max(0, Number(row.attempt_count || 0)),
            processingToken: row.processing_token ? String(row.processing_token) : null,
          };
          this.db.prepare(`
            UPDATE intel_world_memory_ingress_receipts
            SET content_hash = ?, delivery_key = ?, source_id = ?, content_revision = ?, policy_revision = ?,
                source_revision = ?, source_revision_number = ?, generation = ?, producer_id = ?, origin_class = ?,
                projection_policy = ?, status = 'processing', error_json = NULL, outcome = 'retryable',
                attempt_count = ?, processing_token = ?, updated_at = ?
            WHERE id = ?
          `).run(contentHash, delivery.deliveryKey, delivery.sourceId, delivery.contentRevision, delivery.policyRevision,
            delivery.sourceRevision, delivery.sourceRevisionNumber, delivery.generation, producerPolicy.producerId,
            producerPolicy.originClass, projectionPolicy, attemptCount, processingToken, at, row.id);
          claimedReceipt = true;
          claimedAttemptCount = attemptCount;
          return undefined;
        };

        if (existing) {
          const early = handleExisting(existing);
          if (early) return early;
        } else {
          const proposedReceiptId = id('wm_ingress');
          const insert = this.db.prepare(`
            INSERT OR IGNORE INTO intel_world_memory_ingress_receipts
              (id, idempotency_key, content_hash, producer_id, origin_class, projection_policy, status,
               source_ids_json, effect_counts_json, error_json, created_at, updated_at, delivery_key, source_id,
               content_revision, policy_revision, source_revision, source_revision_number, generation, outcome, attempt_count,
               processing_token)
            VALUES (?, ?, ?, ?, ?, ?, 'processing', '[]', '{"sources":0,"candidateObjects":0,"candidateRelations":0}', NULL,
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, 'retryable', 1, ?)
          `).run(proposedReceiptId, idempotencyKey, contentHash, producerPolicy.producerId, producerPolicy.originClass,
            projectionPolicy, at, at, delivery.deliveryKey, delivery.sourceId, delivery.contentRevision,
            delivery.policyRevision, delivery.sourceRevision, delivery.sourceRevisionNumber, delivery.generation, processingToken);
          if (insert.changes > 0) {
            receiptId = proposedReceiptId;
            claimedReceipt = true;
            claimedAttemptCount = 1;
            claimBaseline = null;
          } else {
            existing = findReceipt();
            if (!existing) throw new Error('World Memory ingress receipt could not be claimed.');
            const early = handleExisting(existing);
            if (early) return early;
          }
        }

        const lifecycle = this.db.prepare('SELECT * FROM intel_world_memory_source_lifecycle WHERE source_id = ?').get(delivery.sourceId) as any;
        const currentGeneration = Number.isSafeInteger(Number(lifecycle?.generation)) ? Number(lifecycle.generation) : 0;
        const currentState = String(lifecycle?.state || 'live');
        const currentRevisionNumber = lifecycle?.source_revision_number == null ? null : Number(lifecycle.source_revision_number);
        const currentContentRevision = lifecycle?.content_revision ? String(lifecycle.content_revision) : null;
        const sameSemanticRevision = currentContentRevision === delivery.contentRevision
          && String(lifecycle?.policy_revision || '') === delivery.policyRevision;
        const incomingRevisionNumber = delivery.sourceRevisionNumber;
        if (delivery.generation < currentGeneration
          || (currentState === 'deleted' && delivery.generation <= currentGeneration)
          || (currentRevisionNumber != null && incomingRevisionNumber == null && !sameSemanticRevision)
          || (currentRevisionNumber != null && incomingRevisionNumber != null && incomingRevisionNumber < currentRevisionNumber)) {
          const currentSourceId = delivery.sourceId;
          const updatedAt = nowIso();
          const staleReceiptUpdate = this.db.prepare(`
            UPDATE intel_world_memory_ingress_receipts
            SET status = 'completed', source_ids_json = ?, effect_counts_json = ?, error_json = NULL,
                content_hash = ?, delivery_key = ?, source_id = ?, content_revision = ?, policy_revision = ?,
                source_revision = ?, source_revision_number = ?, generation = ?, outcome = 'stale',
                processing_token = NULL, updated_at = ?
            WHERE id = ? AND status = 'processing' AND processing_token = ?
          `).run(stringify(lifecycle ? [currentSourceId] : []), stringify({ sources: 0, candidateObjects: 0, candidateRelations: 0 }),
            contentHash, delivery.deliveryKey, currentSourceId, delivery.contentRevision, delivery.policyRevision,
            delivery.sourceRevision, delivery.sourceRevisionNumber, delivery.generation, updatedAt, receiptId, processingToken);
          if (staleReceiptUpdate.changes !== 1) {
            throw new Error('World Memory ingress claim was lost before stale completion.');
          }
          this.db.prepare(`
            INSERT INTO intel_world_memory_mutation_audit
              (id, request_id, producer_id, action, target_type, target_id, before_revision, after_revision, payload_hash, created_at)
            VALUES (?, ?, ?, 'ingest_stale', 'source', ?, NULL, NULL, ?, ?)
          `).run(id('wm_audit'), receiptId, producerPolicy.producerId, currentSourceId, contentHash, updatedAt);
          const receiptRow = this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE id = ?').get(receiptId) as any;
          return {
            replayed: false,
            outcome: 'stale',
            receipt: this.worldMemoryIngressReceiptFromRow(receiptRow),
          };
        }
        if (currentRevisionNumber != null && incomingRevisionNumber != null && incomingRevisionNumber === currentRevisionNumber
          && currentContentRevision && currentContentRevision !== delivery.contentRevision) {
          throw Object.assign(new Error('World Memory source revision number was reused for different content.'), { statusCode: 409 });
        }

        const marks = this.worldMemoryWriteMarks();
        // V2 ingress always terminates in the evidence/extraction layer.
        // Canonical object and relation creation requires the separate,
        // transactional promotion-batch authority below.
        const previousSourceRow = this.db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(delivery.sourceId) as any;
        const result = this.ingestWorldMemoryPacket(packet, { materializeCanonical: false, delivery, [verifiedIngress]: true });
        this.db.prepare(`
          UPDATE intel_world_memory_sources
          SET origin_class = ?, projection_policy = ?
          WHERE id = ?
        `).run(producerPolicy.originClass, projectionPolicy, result.source.id);
        const restored = previousSourceRow?.deleted_at && this.db.prepare('SELECT 1 FROM intel_world_memory_sources WHERE id = ? AND deleted_at IS NULL').get(delivery.sourceId) ? 1 : 0;
        const effects = this.worldMemoryEffectsSince(marks, restored);
        try {
          assertWorldMemoryWriteEffectsWithinBudget(producerPolicy, effects);
        } catch (error) {
          throw Object.assign(error instanceof Error ? error : new Error(String(error)), { statusCode: 409 });
        }
        const sourceDelivery = previousSourceRow?.metadata_json
          ? parseJson<Record<string, unknown>>(previousSourceRow.metadata_json, {}).worldMemoryDelivery
          : null;
        const previousWasLive = Boolean(previousSourceRow && !previousSourceRow.deleted_at);
        const previousWasSame = previousWasLive
          && previousSourceRow.content_hash === result.source.contentHash
          && sourceDelivery && typeof sourceDelivery === 'object'
          && String((sourceDelivery as Record<string, unknown>).contentRevision || '') === delivery.contentRevision
          && String((sourceDelivery as Record<string, unknown>).policyRevision || '') === delivery.policyRevision
          && String((sourceDelivery as Record<string, unknown>).producerId || '') === delivery.producerId
          && String((sourceDelivery as Record<string, unknown>).originClass || '') === delivery.originClass
          && String((sourceDelivery as Record<string, unknown>).projectionPolicy || '') === delivery.projectionPolicy
          && Number((sourceDelivery as Record<string, unknown>).generation || 0) === delivery.generation;
        const outcome: WorldMemoryIngressOutcome = previousWasSame
          ? 'reused'
          : previousSourceRow ? 'updated' : 'created';
        const updatedAt = nowIso();
        const completedReceiptUpdate = this.db.prepare(`
          UPDATE intel_world_memory_ingress_receipts
          SET status = 'completed', source_ids_json = ?, source_id = ?, effect_counts_json = ?, error_json = NULL,
              content_hash = ?, delivery_key = ?, content_revision = ?, policy_revision = ?, source_revision = ?,
              source_revision_number = ?, generation = ?, outcome = ?, processing_token = NULL, updated_at = ?
          WHERE id = ? AND status = 'processing' AND processing_token = ?
        `).run(stringify([result.source.id]), result.source.id, stringify(effects), contentHash, delivery.deliveryKey,
          delivery.contentRevision, delivery.policyRevision, delivery.sourceRevision, delivery.sourceRevisionNumber,
          delivery.generation, outcome, updatedAt, receiptId, processingToken);
        if (completedReceiptUpdate.changes !== 1) {
          throw new Error('World Memory ingress claim was lost before completion.');
        }
        this.db.prepare(`
          INSERT INTO intel_world_memory_source_lifecycle
            (source_id, generation, state, content_revision, policy_revision, source_revision, source_revision_number, deleted_reason, updated_at)
          VALUES (?, ?, 'live', ?, ?, ?, ?, NULL, ?)
          ON CONFLICT(source_id) DO UPDATE SET
            generation = excluded.generation,
            state = 'live',
            content_revision = excluded.content_revision,
            policy_revision = excluded.policy_revision,
            source_revision = excluded.source_revision,
            source_revision_number = excluded.source_revision_number,
            deleted_reason = NULL,
            updated_at = excluded.updated_at
        `).run(delivery.sourceId, delivery.generation, delivery.contentRevision, delivery.policyRevision,
          delivery.sourceRevision, delivery.sourceRevisionNumber, updatedAt);
        this.db.prepare(`
          INSERT INTO intel_world_memory_mutation_audit
            (id, request_id, producer_id, action, target_type, target_id, before_revision, after_revision, payload_hash, created_at)
          VALUES (?, ?, ?, 'ingest', 'source', ?, NULL, NULL, ?, ?)
        `).run(id('wm_audit'), receiptId, producerPolicy.producerId, result.source.id, contentHash, updatedAt);
        const receiptRow = this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE id = ?').get(receiptId) as any;
        return { replayed: false, outcome, receipt: this.worldMemoryIngressReceiptFromRow(receiptRow), result };
      })();
      return response;
    } catch (error) {
      const failedAt = nowIso();
      const errorPayload = stringify({ message: error instanceof Error ? error.message : String(error) });
      const errorOutcome: WorldMemoryIngressOutcome = (error as { statusCode?: number })?.statusCode === 403
        || (error as { statusCode?: number })?.statusCode === 409 ? 'rejected' : 'retryable';
      if (claimedReceipt) {
        const failureAttemptCount = Math.max(1, claimedAttemptCount);
        if (claimBaseline) {
          // The materialization transaction rolled back, so recover only if
          // the row is still exactly the claim state that this attempt owned.
          // A competing retry will have changed the token, status, or attempt
          // count and must never be overwritten by this late failure.
          this.db.prepare(`
            UPDATE intel_world_memory_ingress_receipts
            SET status = 'failed', error_json = ?, outcome = ?, updated_at = ?, delivery_key = ?, source_id = ?,
                content_hash = ?, content_revision = ?, policy_revision = ?, source_revision = ?, source_revision_number = ?,
                generation = ?, attempt_count = ?, processing_token = NULL
            WHERE id = ? AND status = ? AND attempt_count = ? AND processing_token IS ?
          `).run(errorPayload, errorOutcome, failedAt, delivery.deliveryKey, delivery.sourceId, contentHash, delivery.contentRevision,
            delivery.policyRevision, delivery.sourceRevision, delivery.sourceRevisionNumber, delivery.generation,
            failureAttemptCount, claimBaseline.id, claimBaseline.status, claimBaseline.attemptCount, claimBaseline.processingToken);
        } else {
          // A newly inserted receipt was rolled back. Insert the failure only
          // if no other caller won the idempotency or semantic-delivery key.
          // INSERT OR IGNORE deliberately performs no follow-up update on a
          // competing receipt.
          this.db.prepare(`
            INSERT OR IGNORE INTO intel_world_memory_ingress_receipts
              (id, idempotency_key, content_hash, producer_id, origin_class, projection_policy, status, source_ids_json,
               effect_counts_json, error_json, created_at, updated_at, delivery_key, source_id, content_revision,
               policy_revision, source_revision, source_revision_number, generation, outcome, attempt_count, processing_token)
            VALUES (?, ?, ?, ?, ?, ?, 'failed', '[]', '{"sources":0,"candidateObjects":0,"candidateRelations":0}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
          `).run(id('wm_ingress'), idempotencyKey, contentHash, producerPolicy.producerId, producerPolicy.originClass,
            projectionPolicy, errorPayload, failedAt, failedAt, delivery.deliveryKey, delivery.sourceId, delivery.contentRevision,
            delivery.policyRevision, delivery.sourceRevision, delivery.sourceRevisionNumber, delivery.generation, errorOutcome, failureAttemptCount);
        }
      }
      throw error;
    }
  }

  /** File source + reviewed objects share one canonical transaction and replay receipt.
   * Analytics supplies host-validated source locators; models have no access to this method. */
  findAnalyticsIdentityMatches(entityType:string,identifier:ResearchIdentifier){return readResearchIdentityMatches(this.db,entityType,identifier);}

  /** Which of these names already name a live record of this kind (the indexed lower-case label), outside one producer's
   * own keys. Live dataset graphs keep name-keyed nodes separate and report these as "same name, review": never a merge. */
  /** Takes one source's support away from a relation. The relation stays while another source still holds it; with no
   * source left it is deleted with the reason given. Returns whether the relation is still live. */
  retireWorldMemoryRelationContribution(input:{relationId:string;sourceId:string;reason:string}):boolean{
    return this.db.transaction(()=>{
      const row=this.db.prepare('SELECT id,deleted_at FROM intel_world_memory_relations WHERE id=?').get(input.relationId) as {id:string;deleted_at:string|null}|undefined;
      if(!row||row.deleted_at)return false;
      if(!this.db.prepare('SELECT 1 FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?').get(input.relationId,input.sourceId))return true;
      const at=nowIso();
      this.db.prepare('DELETE FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?').run(input.relationId,input.sourceId);
      this.db.prepare("UPDATE intel_world_memory_confidence_contributions SET is_active=0,updated_at=? WHERE target_type='relation' AND target_id=? AND source_id=?").run(at,input.relationId,input.sourceId);
      if(this.refreshWorldMemoryRelationEvidence(input.relationId))return true;
      this.deleteWorldMemoryRelation(input.relationId,input.reason);
      return false;
    })();
  }

  readWorldMemoryLabelMatches(kind:WorldMemoryObject['kind'],labels:readonly string[],excludeKeyPrefix:string):Set<string>{
    const query=this.db.prepare('SELECT 1 FROM intel_world_memory_objects WHERE normalized_label=lower(?) AND kind=? AND deleted_at IS NULL AND substr(canonical_key,1,?)<>? LIMIT 1');
    const found=new Set<string>();
    for(const label of labels.slice(0,2_000))if(query.get(label,kind,excludeKeyPrefix.length,excludeKeyPrefix))found.add(label);
    return found;
  }

  commitAnalyticsSourceReview(input: {
    idempotencyKey: string; expectedGraphRevision: number; packet: WorldMemoryIngestRequest;
    objects: WorldMemoryPromotionBatchRequest['objects']; relations: WorldMemoryPromotionBatchRequest['relations'];
    matches?:ReviewedIdentityMatch[];
  }): WorldMemoryPromotionBatchResult & { sourceId: string } {
    const key = String(input.idempotencyKey || '');
    if (!key.startsWith('analytics:') || key.length > 150 || !input.objects.length || input.objects.length > 501 || input.relations.length > 500) throw Object.assign(Error('Invalid reviewed Analytics admission.'), {statusCode:400});
    const matches=input.matches||[];
    if(matches.length>500||new Set([...input.objects.map(item=>item.clientRef),...matches.map(item=>item.clientRef)]).size!==input.objects.length+matches.length)throw Error('Repeated identity review references.');
    const hash = sha256({packet:input.packet,objects:input.objects,relations:input.relations,...(matches.length?{matches}:{})});
    const previous = this.db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE idempotency_key=?').get(key) as any;
    if (previous?.payload_hash && previous.payload_hash !== hash) throw Object.assign(Error('Import receipt was reused for changed source decisions.'),{statusCode:409});
    if (previous?.status === 'completed') return {...parseJson<WorldMemoryPromotionBatchResult & {sourceId:string}>(stagingBatchResult(this.db,previous),{} as any),replayed:true};
    return this.db.transaction(() => {
      const revision=this.getWorldMemoryGraphRevision();
      for(const match of matches){const target=readResearchIdentityMatches(this.db,match.entityType,match.identifier,match.objectId)[0];if(!target||target.revision!==match.expectedRevision)throw Object.assign(Error('A chosen identity changed. Recheck its exact identifier before admission.'),{statusCode:409});}
      if (revision !== input.expectedGraphRevision) {
        // These are source-owned, new keys. Unrelated Feed admissions cannot
        // change their reviewed meaning. Revalidate every touched key atomically.
        const sourceId=String(input.packet.metadata?.analyticsSourceId||'');
        const refs=new Set([...input.objects.map(item=>item.clientRef),...matches.map(item=>item.clientRef)]);
        const safeNewKeys=sourceId&&input.expectedGraphRevision<=revision&&input.objects.every(item=>!item.object.id&&(item.object.canonicalKey==='analytics-source:'+sourceId||item.object.canonicalKey?.startsWith('analytics:'+sourceId+':'))&&!this.db.prepare('SELECT 1 FROM intel_world_memory_objects WHERE canonical_key=?').get(item.object.canonicalKey))&&input.relations.every(item=>refs.has(item.sourceRef)&&refs.has(item.targetRef));
        if(!safeNewKeys)throw Object.assign(Error('Memory changed for this import. Refresh the preview before adding records.'),{statusCode:409});
      }
      const source = this.ingestWorldMemoryEnvelopeV2({schemaVersion:2,idempotencyKey:key+':source',producerId:'analytics-file-intake',originClass:'raw_observation',requestedProjectionPolicy:'observations_only',packet:input.packet},{clientSubmission:false});
      const sourceId=source.receipt.sourceIds[0];
      if (!sourceId) throw Error('Source admission did not return its canonical identity.');
      const matchedRefs=new Map(matches.map(match=>[match.clientRef,match.objectId]));
      const relations=input.relations.map(item=>({...item,sourceRef:matchedRefs.get(item.sourceRef)||item.sourceRef,targetRef:matchedRefs.get(item.targetRef)||item.targetRef}));
      const result={...this.commitWorldMemoryPromotionBatch({idempotencyKey:key+':objects',producerId:'analytics-import-review',originSourceId:sourceId,expectedGraphRevision:this.getWorldMemoryGraphRevision(),objects:input.objects,relations},{clientSubmission:false}),sourceId};
      // Attach a source contribution without upserting or inflating confidence in
      // the existing identity. The reviewed quote remains on the mention link.
      for(const match of matches){
        const existing=this.db.prepare("SELECT local_references_json FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=? AND role='mentioned_in'").get(match.objectId,sourceId) as any;
        const refs=[...new Set([...parseJson<string[]>(existing?.local_references_json,[]),match.localReference])].slice(0,128),at=nowIso();
        this.db.prepare(`INSERT INTO intel_world_memory_object_sources(object_id,source_id,role,confidence,extraction_method,provenance_json,local_reference,local_references_json,created_at,updated_at) VALUES(?,?,'mentioned_in',0.5,'analytics-reviewed-identifier',?,?,?,?,?) ON CONFLICT(object_id,source_id,role) DO UPDATE SET local_references_json=excluded.local_references_json,updated_at=excluded.updated_at`).run(match.objectId,sourceId,stringify({identifier:match.identifier,reviewedObjectRevision:match.expectedRevision}),refs[0],stringify(refs),at,at);
        this.db.prepare('UPDATE intel_world_memory_objects SET updated_at=?,revision=revision+1 WHERE id=?').run(at,match.objectId);
        result.objects.push({clientRef:match.clientRef,object:this.getWorldMemoryObject(match.objectId)!});
      }
      result.graphRevision=this.getWorldMemoryGraphRevision();
      const at=nowIso();
      const stored=completedStagingColumns(stringify(input),stringify(result),stagingDictionaries(this.db));
      this.db.prepare(`INSERT INTO intel_world_memory_staging_batches(id,idempotency_key,producer_id,payload_hash,status,expected_graph_revision,payload_json,payload_z,result_json,result_z,error_json,created_at,updated_at,committed_at) VALUES(?,?,?,?, 'completed',?,?,?,?,?,NULL,?,?,?)`).run(id('wm_stage'),key,'analytics-import-review',hash,input.expectedGraphRevision,stored.payloadJson,stored.payloadZ,stored.resultJson,stored.resultZ,at,at,at);
      return result;
    })();
  }

  /** Lossless typed originals in the same canonical database. Retrieval chunks
   * remain projections; normalized/overlapping text is not a JSON backup. */
  retainStructuredMemoryPayload(sourceId:string,namespace:string,payload:unknown,near?:string) {
    if(isLegacyDossierNamespace(namespace)||this.legacyDossierSourceId(sourceId))
      throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
    const text=JSON.stringify(payload),bytes=Buffer.byteLength(text||'');
    if(!text||bytes>1024*1024||!/^[-a-z0-9]{1,80}$/.test(namespace))throw Error('Structured source payload exceeds its retention bound.');
    return this.db.transaction(()=>{
      const source=this.getWorldMemorySourceById(sourceId);
      if(!source||source.deletedAt||source.quarantineStatus!=='clear')throw Object.assign(Error('Source is unavailable; its payload cannot be retained.'),{statusCode:410});
      return this.sourcePayloads.keep(sourceId,namespace,payload,text,nowIso(),near);
    })();
  }
  /** How each kept version is stored, shared and counted (storage/sourcePayloads.ts). */
  private get sourcePayloads(){return this.payloadStore??=new SourcePayloads(this.db,()=>this.worldMemoryKey);}
  private payloadStore?:SourcePayloads;
  /** A payload above the 1 MiB single-payload bound, kept under the record's own
   * source as ordered parts plus a manifest. The source's policy, expiry, withdrawal
   * and restore govern every part; there is no second grant model. All parts and the
   * manifest commit in one transaction, so a partial payload is never readable. */
  hasPayloadManifest(sourceId:string,namespace:string){
    if(isLegacyDossierNamespace(namespace)||this.legacyDossierSourceId(sourceId))return false;
    return !!this.db.prepare('SELECT 1 FROM intel_world_memory_payloads WHERE source_id=? AND namespace=?').get(sourceId,namespace);
  }
  retainLargeMemoryPayload(sourceId:string,namespace:string,payload:unknown,studioPin?:string) {
    if(isLegacyDossierNamespace(namespace)||this.legacyDossierSourceId(sourceId))
      throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
    const text=JSON.stringify(payload),bytes=Buffer.byteLength(text||'');
    if(!text||bytes>32*1024*1024)throw Object.assign(Error('A large record may hold up to 32 MiB.'),{statusCode:413});
    if(!/^[-a-z0-9]{1,70}$/.test(namespace))throw Error('Invalid large payload namespace.');
    const PART_CHARS=150_000;// JSON-escaped worst case stays below the 1 MiB part bound
    const parts:string[]=[];for(let at=0;at<text.length;at+=PART_CHARS)parts.push(text.slice(at,at+PART_CHARS));
    if(parts.length>999)throw Error('Too many payload parts.');
    return this.db.transaction(()=>{
      const hash=sha256(text);
      checkStudioPart(this.db,this,sourceId,namespace,payload,bytes,hash,studioPin);
      // Another writer may have finished after the review. Never replace
      // an existing manifest on repair. The client verifies its full body.
      if(studioPin!==undefined&&this.hasPayloadManifest(sourceId,namespace))
        throw Object.assign(Error('This report already has a body.'),{statusCode:409});
      // An earlier large body of the same item: each part is kept against its own part there.
      const earlier=(this.db.prepare("SELECT namespace FROM intel_world_memory_payloads WHERE source_id=? AND namespace GLOB 'large-*' AND namespace NOT GLOB '*-p[0-9]*' AND namespace<>? ORDER BY created_at DESC LIMIT 1").get(sourceId,namespace)as{namespace:string}|undefined)?.namespace;
      parts.forEach((part,index)=>this.retainStructuredMemoryPayload(sourceId,`${namespace}-p${index}`,part,earlier&&`${earlier}-p${index}`));
      const manifest=this.retainStructuredMemoryPayload(sourceId,namespace,{schema:'gods-eye.memory-payload-parts/v1',parts:parts.length,bytes,sha256:hash});
      if(sourceId.startsWith('wm_app_data_files_report-studio-')&&namespace==='large-'+hash.slice(0,32)){
        const source=this.getWorldMemorySourceById(sourceId);
        if(source&&Array.isArray(source.metadata.deskPermits)){
          const header=this.readStructuredMemoryPayload(sourceId,'saved-file-'+source.contentHash) as
            {content?:{data?:{largePayload?:{sha256:string;namespace:string;bytes:number}}}}|null;
          const large=header?.content?.data?.largePayload;
          if(large?.sha256===hash&&large.namespace===namespace&&large.bytes===bytes)
            acknowledgeDeskBody(this.db,sourceId,source.contentHash,payload);
        }
      }
      return manifest;
    })();
  }
  /** Bytes the kept versions really take, against the 256 MiB bound (17 Dec 2026: optional copies such as a research
   * answer's generated images are kept only while the store has room for the originals that must be kept). */
  memoryPayloadBytes(){return this.sourcePayloads.usedBytes();}
  readLargeMemoryPayload(sourceId:string,namespace:string):unknown|null {
    const manifest=this.readStructuredMemoryPayload(sourceId,namespace) as {schema?:string;parts?:number;bytes?:number;sha256?:string}|null;
    if(!manifest||manifest.schema!=='gods-eye.memory-payload-parts/v1')return manifest;
    let text='';
    for(let index=0;index<Number(manifest.parts);index++){
      const part=this.readStructuredMemoryPayload(sourceId,`${namespace}-p${index}`);
      if(typeof part!=='string')throw Error('A large payload part is missing; nothing partial is returned.');
      text+=part;
    }
    if(Buffer.byteLength(text)!==manifest.bytes||sha256(text)!==manifest.sha256)throw Error('Large payload integrity check failed.');
    return JSON.parse(text);
  }
  readStructuredMemoryPayload(sourceId:string,namespace:string):unknown|null {
    if(isLegacyDossierNamespace(namespace)||isLegacyDossierSource({id:sourceId}))return null;
    const source=this.getWorldMemorySourceForWrite(sourceId);
    if(isLegacyDossierSource(source))return null;
    if(source&&(source.deletedAt||source.quarantineStatus!=='clear'))throw Object.assign(Error('This source was withdrawn; retained cache cannot restore it.'),{statusCode:410});
    if(!source)return null;
    if(source.metadata.linkedSituationAlert===true && !this.db.prepare(`SELECT 1 FROM intel_world_memory_sources s WHERE s.id=? AND ${linkedSituationAlertCurrentSql('s','source')}`).get(sourceId))
      throw Object.assign(Error('The linked alert is unavailable because a source changed or its access was removed.'),{statusCode:410});
    const row=this.sourcePayloads.find(sourceId,namespace);
    return row?JSON.parse(this.sourcePayloads.text(row)):null;
  }

  /** Compare the original under the same transaction as the new capture, before any
   * receipt or source is advanced. Wall clocks alone cannot order two operators' edits. */
  private checkWorldViewBase(packet: WorldMemoryIngressEnvelopeV2['packet'], prior: WorldMemorySource | null | undefined, content: unknown) {
    const prefix = 'wm_app_data_world-map-views_';
    const sourceId = deriveWorldMemorySourceId(packet);
    if (!sourceId.startsWith(prefix) && packet.sourceApp !== 'world-map-views') return false;
    const conflict = () => Object.assign(Error('The saved view changed. Review both versions in Situations.'), { statusCode: 409 });
    const edition = (body: unknown) => {
      const payload = body as { content?: { data?: { schema?: string; scene?: { id?: string } } } } | null;
      const data = payload?.content?.data;
      if (data?.schema !== 'gods-eye.world-map-view.v1' || !data.scene?.id || prefix + data.scene.id !== sourceId) throw conflict();
      return { scene: data.scene, key: sha256(worldViewRevisionText(data.scene)) };
    };
    const bases = packet.metadata?.worldViewBases ?? [];
    if (packet.id !== sourceId || packet.sourceApp !== 'world-map-views' || packet.sourceKind !== 'app_data'
      || packet.metadata?.adapterContract !== 'unified-memory-adapter/v1' || !Array.isArray(bases)
      || bases.length > WORLD_VIEW_ANCESTORS + 1 || bases.some(value => typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))) throw conflict();
    const incoming = edition(content);
    const current = prior ? edition(this.readStructuredMemoryPayload(sourceId, 'saved-file-' + prior.contentHash)) : undefined;
    if (current) {
      if (current.key !== incoming.key && !bases.includes(current.key)) throw conflict();
    } else if (bases.length && packet.metadata.worldViewCreate !== true) throw conflict();
    if (current?.key !== incoming.key) checkNewSituationMarks(this.db, current?.scene, incoming.scene);
    return true;
  }

  resolveNotepadScope(noteId:string) { return this.withWorldMemoryReadSnapshot(()=>resolveNotepadScope(this.db,this,noteId)); }
  openNotepadSnapshot(ref:NotepadReadRef) { return this.withWorldMemoryReadSnapshot(()=>openNotepadSnapshot(this.db,this,ref)); }
  saveNotepadSnapshot(input:NotepadSaveRequest,research:boolean) { return saveNotepadSnapshot(this.db,this,input,research); }

  /** The local Predictions chart owner is the only writer of checked price calculations. */
  retainPredictionPriceCapture(envelope:WorldMemoryIngressEnvelopeV2){
    const packet=envelope.packet;
    if(packet.sourceApp!=='predictions'||packet.sourceKind!=='app_data'||
      !/^wm_app_data_predictions_price-history-[a-f0-9]{64}$/.test(packet.id||'')||
      packet.metadata?.type!=='price_history'||packet.metadata?.recordType!=='calculation_receipt'||
      packet.metadata?.predictionPriceOwnerVersion!==1)
      throw Object.assign(Error('The price calculation does not match its owner.'),{statusCode:409});
    return this.retainLibraryCapture(envelope,false,true);
  }

  predictionPriceSourceCurrent(sourceId:string,version:string,policyRevision:string,generation:number){
    return Boolean(this.db.prepare("SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id=? AND state='live' AND content_revision=? AND policy_revision=? AND generation=?")
      .get(sourceId,version,policyRevision,generation));
  }

  retainLibraryCapture(envelope:WorldMemoryIngressEnvelopeV2,notepadOwner=false,predictionPriceOwner=false){
    if((envelope as {legacyDossierArchive?:unknown}).legacyDossierArchive!==undefined||isLegacyDossierSource(envelope.packet))
      throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
    return this.db.transaction(()=>{
      const original=envelope, request=this.verifyIngress(original);
      const submitted=envelope.packet,prior=submitted.id?this.getWorldMemorySourceForWrite(submitted.id):null;
      const file=reservedFile(request.packet);
      let content:unknown;try{content=JSON.parse(submitted.text||'');}catch{content={text:submitted.text};}
      if(file)checkFileRequest(envelope,prior,content);
      if(!lensWrites.has(original)&&(reservedLensFinding(request.packet)||prior&&reservedLensFinding(prior)))
        throw Object.assign(Error('Use the current picture in Lens to save this finding.'),{statusCode:409});
      checkStudioReportCapture(this.db,this,envelope,prior,content);
      guardNotepadCapture(this.db,submitted,prior,notepadOwner);
      // F-018: a skip names its reason; a withdrawn record is not retained again.
      if(prior?.deletedAt)return {skipped:true as const,reason:'withdrawn' as const};
      if(Number(prior?.metadata.timestamp||0)>Number(submitted.metadata?.timestamp||0))return {skipped:true as const,reason:'newer-revision' as const};
      if(file){
        if(fileProjectionOwner(this.db,request.delivery.sourceId)===false)
          throw Object.assign(Error('The saved file is no longer available for this edit.'),{statusCode:409});
        envelope=boundFilePolicy(envelope,prior,this.db);
      }
      checkSavedNeuralLayer(this,submitted);
      envelope=inheritLibraryCapture(prior?this.captureAfterRestore(envelope,prior.id):envelope,prior,this);
      if(file && prior)envelope=exactFileReplay(envelope,prior);
      if (submitted.id?.startsWith('wm_app_data_world-map-views_')) envelope=this.worldViewPolicy(envelope,prior);
      const packet=envelope.packet;
      const checkedPersonalList = personalLists.has(deriveWorldMemorySourceId(packet));
      if (checkedPersonalList) {
        const kind = packet.id?.slice('wm_app_data_stock-desk-lists_'.length);
        const list = content as {id?:string;type?:string;content?:{data?:{kind?:string;schema?:string}}};
        if (packet.sourceApp !== 'stock-desk-lists' || packet.sourceKind !== 'app_data' ||
            packet.metadata?.type !== 'stock-'+kind || list?.id !== kind || list?.type !== packet.metadata.type ||
            list.content?.data?.schema !== 'gods-eye.stock-desk-list.v1' || list.content.data.kind !== kind)
          throw Object.assign(Error('This personal list does not match its saved record.'),{statusCode:409});
        envelope=this.personalListPolicy(envelope,prior);
      }
      const checkedWorldView = this.checkWorldViewBase(packet, prior, content);
      const checkedAlertCapture = this.checkSituationAlertCapture(packet, prior, content);
      const checkedMapPicture = packet.sourceApp === 'world-map-captures';
      if (checkedMapPicture) {
        const metadata = envelope.packet.metadata;
        if (metadata?.recordType !== 'map_capture' || typeof metadata.originalId !== 'string' || metadata.originalIds)
          throw Object.assign(Error('The map picture needs its own original.'), { statusCode:409 });
        const file = this.db.prepare('SELECT metadata FROM workspace_originals WHERE id=?').get(metadata.originalId) as {metadata:string}|undefined;
        if (!file) throw Object.assign(Error('The saved map picture is unavailable.'), { statusCode:409 });
        checkMapCaptureFile(JSON.parse(file.metadata), (content as {content?:unknown})?.content, metadata.parentRecords);
      }
      const checked=envelope===original?request:this.verifyIngress(envelope);
      this.checkCaptureOwner(checked.packet,{checkedWorldView,checkedPersonalList,checkedMapPicture,checkedAlertCapture,checkedLibraryCapture:true,checkedPredictionPrice:predictionPriceOwner});
      const kept=prior&&this.keptCaptureReceipt(envelope,prior,content);
      if(kept)return file?{...kept,fileProof:fileCaptureProof(this.db,request.delivery,checked.delivery,kept,kept.objectId)}:kept;
      const result=this.writeVerifiedIngress(envelope,checked);
      if(result.result){
        const source=result.result.source;
        this.retainStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash,content);
        const object=this.projectLibrarySource(source.id);
        if(object)this.linkRecordParents(object.id);
        if(object&&source.sourceApp==='files'&&Array.isArray(source.metadata.deskPermits))
          acknowledgeDeskBody(this.db,source.id,source.contentHash,content);
        const fileProof=file?fileCaptureProof(this.db,request.delivery,checked.delivery,result,object?.id):undefined;
        return {...result,objectId:object?.id,...(fileProof?{fileProof}:{})};
      }
      return result;
    })();
  }

  /** Linked alert text may enter Memory only with its actual situation and
   * article parents pinned. Old independent alerts retain their prior path. */
  private checkSituationAlertCapture(packet:WorldMemoryIngressEnvelopeV2['packet'],prior:WorldMemorySource|null|undefined,content:unknown):boolean {
    if(packet.sourceApp!=='alerts'||packet.sourceKind!=='app_data')return false;
    if(hasPrivateMarketTie(content))throw Object.assign(Error('Only local Alerts can show personal list matches.'),{statusCode:409});
    const data=(content as {content?:{data?:{sources?:unknown;situationMatches?:unknown}}})?.content?.data;
    const sources=Array.isArray(data?.sources)?data.sources as Array<Record<string,any>>:[];
    const matches=Array.isArray(data?.situationMatches)?data.situationMatches as Array<Record<string,any>>:[];
    const scopes=[...matches,...sources.flatMap(source=>source?.situation?[source.situation]:[])];
    const linked=scopes.some(scope=>scope?.parent!=null);
    const conflict=()=>Object.assign(Error('The linked alert needs its exact current situation and article parents. The local alert was preserved.'),{statusCode:409});
    if(!linked){
      if(packet.metadata?.linkedSituationAlert===true||prior?.metadata.linkedSituationAlert===true)throw conflict();
      return true;
    }
    if(packet.metadata?.linkedSituationAlert!==true||!scopes.length||scopes.length>100||!sources.length||sources.length>12)throw conflict();
    const ownPolicy=resolveWorldMemoryPolicyEnvelope(packet);
    if(packet.sensitivity!=='restricted'||ownPolicy.sensitivity!=='restricted'||ownPolicy.exportPolicy!=='prohibited'||
      ownPolicy.modelProcessing!=='prohibited'||!ownPolicy.allowedApplications.includes('alerts'))throw conflict();
    const parsed=canonicalParentPinSchema.array().min(1).max(200).safeParse(packet.metadata.parentRecordPins);
    if(!parsed.success||new Set(parsed.data.map(pin=>pin.objectId)).size!==parsed.data.length)throw conflict();
    const pins=new Map(parsed.data.map(pin=>[pin.objectId,pin]));
    for(const scope of scopes){
      const pin=canonicalParentPinSchema.safeParse(scope?.parent);
      if(!pin.success||pin.data.sources.length!==1||pin.data.sources[0].sourceId!=='wm_app_data_world-map-views_'+scope.viewId)throw conflict();
      const expected=pins.get(pin.data.objectId);
      if(!expected||expected.revision!==pin.data.revision||!sameCanonicalSourceVersions(expected.sources,pin.data.sources))throw conflict();
    }
    for(const source of sources){
      if(typeof source?.articleId!=='string'||typeof source?.revisionId!=='string')throw conflict();
      const identity=this.resolveWorldMemoryObjectIdentity({canonicalKey:canonicalNewsArticleObjectKey(source.articleId)});
      const object=identity&&this.getWorldMemoryObject(identity.objectId);
      if(!object||object.metadata.canonicalRevisionId!==source.revisionId||!pins.has(object.id))throw conflict();
    }
    for(const parent of this.parentRecordPolicies(parsed.data.map(pin=>pin.objectId))){
      if(!parent.live||!['public','internal'].includes(parent.sensitivity)||!parent.sources.length||parent.sources.some(source=>{
        const policy=source.policy as (SourcePolicy & {version?:number;approvedBy?:string})|undefined;
        if(!['public','internal'].includes(source.sensitivity)||!policy||policy.version!==1||policy.approvedBy!=='server_policy_v1'||
          !policy.approvedAt||!Number.isFinite(Date.parse(policy.approvedAt))||!Array.isArray(policy.allowedApplications)||
          !policy.allowedApplications.includes('alerts')||!['indefinite','1_year','30_days'].includes(String(policy.retention))||
          (policy.expiresAt!=null&&!Number.isFinite(Date.parse(policy.expiresAt))))return true;
        const expiry=sourcePolicyExpiry(policy);
        return !!expiry&&Date.parse(expiry)<=Date.now();
      }))throw conflict();
    }
    return true;
  }

  /** A map edit cannot grant an application or discard restrictions the source
   * already carries. The Alerts grant is issued only by the operator action
   * below; in-flight app captures therefore cannot undo it or re-grant it. */
  private personalListPolicy(envelope:WorldMemoryIngressEnvelopeV2, prior:WorldMemorySource|null):WorldMemoryIngressEnvelopeV2 {
    const supplied=envelope.delivery, packet=envelope.packet;
    const deny = () => Object.assign(Error('Reopen this saved list before making changes.'),{statusCode:409});
    const producer=assertWorldMemoryProducerMaySubmitFromClient(envelope.producerId);
    const projection=resolveWorldMemoryProjectionPolicy(producer.projectionPolicy,envelope.requestedProjectionPolicy);
    if (supplied) {
      const expected=createWorldMemoryDeliveryIdentity(packet,{producerId:producer.producerId,originClass:producer.originClass,projectionPolicy:projection,
        sourceRevision:supplied.sourceRevision,sourceRevisionNumber:supplied.sourceRevisionNumber,generation:supplied.generation});
      if (envelope.originClass!==producer.originClass || Object.keys(expected).some(key=>expected[key as keyof typeof expected]!==supplied[key as keyof typeof supplied])) throw deny();
    }
    const owner = 'stock-desk-lists';
    const previous = prior?.metadata.policyEnvelope as SourcePolicy|undefined;
    if (prior && !mayReadPersonalMarket(prior)) throw deny();
    const apps = packet.metadata?.type === 'stock-holdings' && deriveWorldMemorySourceId(packet)==='wm_app_data_stock-desk-lists_holdings' ? [owner,'alerts'] : [owner];
    const policy=intersectSourcePolicies(previous,packet.metadata?.policyEnvelope as SourcePolicy|undefined,packet.policy,
      {sensitivity:packet.sensitivity},personalMarketFloor,{allowedApplications:apps});
    if (!policy.allowedApplications?.includes(owner)) throw deny();
    // New clients already supply this floor. A legacy retry may only tighten it.
    if (packet.sensitivity===policy.sensitivity && packet.policy && sha256(packet.policy)===sha256(policy)) return envelope;
    return createWorldMemoryIngressEnvelope({...packet,policy,sensitivity:policy.sensitivity},{producerId:envelope.producerId,
      originClass:envelope.originClass,requestedProjectionPolicy:envelope.requestedProjectionPolicy,
      idempotencyKey:'wm-position-policy:'+sha256([envelope.idempotencyKey,policy]),
      sourceRevision:supplied?.sourceRevision,sourceRevisionNumber:supplied?.sourceRevisionNumber,generation:supplied?.generation});
  }

  private worldViewPolicy(envelope:WorldMemoryIngressEnvelopeV2,prior:WorldMemorySource|null|undefined):WorldMemoryIngressEnvelopeV2 {
    const packet=envelope.packet;
    const requested=resolveWorldMemoryPolicyEnvelope(packet);
    if(!prior){
      if(requested.allowedApplications.includes('alerts'))throw Object.assign(Error('Allow Alerts for this saved situation after it reaches Memory.'),{statusCode:409});
      return envelope;
    }
    const old=prior.metadata.policyEnvelope as (SourcePolicy & {version?:number;approvedBy?:string})|undefined;
    if(!old||old.version!==1||old.approvedBy!=='server_policy_v1'||!old.approvedAt||!Number.isFinite(Date.parse(old.approvedAt))||
      !Array.isArray(old.allowedApplications)||!old.allowedApplications.every(app=>typeof app==='string'&&!!app.trim())||
      (old.expiresAt!=null&&!Number.isFinite(Date.parse(old.expiresAt))))
      throw Object.assign(Error('The saved view policy could not be confirmed. Its existing record was preserved.'),{statusCode:409});
    const expiry=sourcePolicyExpiry(old);
    if(expiry&&Date.parse(expiry)<=Date.now())throw Object.assign(Error('The saved view has expired. Its existing record was preserved.'),{statusCode:409});
    // Verify the original transport identity before deriving the host policy.
    const producer=assertWorldMemoryProducerMaySubmitFromClient(envelope.producerId);
    const projection=resolveWorldMemoryProjectionPolicy(producer.projectionPolicy,envelope.requestedProjectionPolicy);
    const supplied=envelope.delivery;
    if(supplied){
      const expected=createWorldMemoryDeliveryIdentity(packet,{producerId:producer.producerId,originClass:producer.originClass,projectionPolicy:projection,
        sourceRevision:supplied.sourceRevision,sourceRevisionNumber:supplied.sourceRevisionNumber,generation:supplied.generation});
      if(envelope.originClass!==producer.originClass||Object.keys(expected).some(key=>expected[key as keyof typeof expected]!==supplied[key as keyof typeof supplied]))
        throw Object.assign(Error('World Memory delivery identity does not match this saved view.'),{statusCode:409});
    }
    const policy=intersectSourcePolicies(old,packet.metadata?.policyEnvelope as SourcePolicy|undefined,packet.policy,{sensitivity:packet.sensitivity});
    const next={...packet,policy};
    // A host-derived receipt is deterministic for this submitted delivery and
    // the current policy; retries do not overwrite an earlier receipt.
    return createWorldMemoryIngressEnvelope(next,{producerId:envelope.producerId,originClass:envelope.originClass,
      requestedProjectionPolicy:envelope.requestedProjectionPolicy,idempotencyKey:'wm-view-policy:'+sha256([envelope.idempotencyKey,policy]),
      sourceRevision:supplied?.sourceRevision,sourceRevisionNumber:supplied?.sourceRevisionNumber,generation:supplied?.generation});
  }

  /** Called only after the Alerts owner validates the exact displayed filter in
   * this same transaction. Policy-only changes keep source text and chunk IDs. */
  setWorldViewAlertsAccess(pin:CanonicalParentPin,allow:boolean):void {
    this.setWorldViewGrant(pin, 'alerts', allow);
  }

  setWorldViewReportAccess(pin:CanonicalParentPin,allow:boolean):void {
    this.setWorldViewGrant(pin, 'report-studio', allow);
  }

  private setWorldViewGrant(pin:CanonicalParentPin,app:'alerts'|'report-studio',allow:boolean):void {
    this.db.transaction(()=>{
      const [ref]=pin.sources, [parent]=this.parentRecordPolicies([pin.objectId]);
      if(!ref||pin.sources.length!==1||!ref.sourceId.startsWith('wm_app_data_world-map-views_')||!parent?.live||
        parent.revision!==pin.revision||!sameCanonicalSourceVersions(pin.sources,parent.sources))
        throw Object.assign(Error('The situation changed. Open it again before changing access.'),{statusCode:409});
      const source=this.getWorldMemorySourceById(ref.sourceId);
      const policy=source?.metadata.policyEnvelope as (SourcePolicy & {version?:number;approvedBy?:string})|undefined;
      const delivery=source?.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
      const life=this.db.prepare('SELECT state,content_revision,generation FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(ref.sourceId) as {state:string;content_revision:string;generation:number}|undefined;
      if(!source||source.deletedAt||source.quarantineStatus!=='clear'||source.sourceApp!=='world-map-views'||source.sourceKind!=='app_data'||
        source.contentHash!==ref.version||!policy||policy.version!==1||policy.approvedBy!=='server_policy_v1'||
        !policy.approvedAt||!Number.isFinite(Date.parse(policy.approvedAt))||!Array.isArray(policy.allowedApplications)||
        !policy.allowedApplications.every(app=>typeof app==='string'&&!!app.trim())||!delivery||life?.state!=='live'||
        life.content_revision!==ref.version||Number(delivery.generation||0)!==Number(life.generation))
        throw Object.assign(Error('The situation policy is unavailable. Its existing record was preserved.'),{statusCode:409});
      const expiry=sourcePolicyExpiry(policy);
      if((policy.expiresAt!=null&&!Number.isFinite(Date.parse(policy.expiresAt)))||(expiry&&Date.parse(expiry)<=Date.now()))
        throw Object.assign(Error('The situation policy has expired or is invalid.'),{statusCode:409});
      if(app==='report-studio' && reportGrantState(policy.allowedApplications) !== !allow)
        throw Object.assign(Error('The situation access changed. Review the current version.'),{statusCode:409});
      const apps=policy.allowedApplications.filter(name=>name!==app);
      if(allow&&apps.length>=32)throw Object.assign(Error('This situation has no room for another application grant.'),{statusCode:409});
      if(allow)apps.push(app);
      if(policy.allowedApplications.includes(app)===allow)return;
      const next={...policy,allowedApplications:apps};
      const policyRevision=worldMemoryPolicyRevision({sourceApp:source.sourceApp,scopeKey:source.scopeKey,sensitivity:source.sensitivity,
        policy:next,createdAt:policy.approvedAt});
      const at=nowIso();
      this.db.prepare('UPDATE intel_world_memory_sources SET metadata_json=?,updated_at=? WHERE id=?').run(
        stringify({...source.metadata,policyEnvelope:next,worldMemoryDelivery:{...delivery,policyRevision}}),at,source.id);
      this.db.prepare('UPDATE intel_world_memory_source_lifecycle SET policy_revision=?,updated_at=? WHERE source_id=?').run(policyRevision,at,source.id);
      this.db.prepare('UPDATE intel_world_memory_graph_revision_cache SET value=value+1 WHERE id=1').run();
      this.db.prepare(`INSERT INTO intel_world_memory_mutation_audit
        (id,request_id,producer_id,action,target_type,target_id,before_revision,after_revision,payload_hash,created_at)
        VALUES(?,?,?,?,'source',?,NULL,NULL,?,?)`).run(id('wm_audit'),id('wm_access'),'operator-situation-'+app,
          app==='alerts'?'situation_alert_access':'situation_report_access',source.id,sha256({allow,policyRevision}),at);
    })();
  }

  /** A restored record is live again under a new generation, which the app that saves it does not know: every later save of
   * the item was refused as an old delivery, so edits after a restore never reached Memory (21 Dec 2026). The person took
   * the withdrawal back, so the save number decides again: a save at least as new as the restored version joins the live
   * generation. An older one, or any save while the record is withdrawn, is refused as before. */
  private captureAfterRestore(envelope:WorldMemoryIngressEnvelopeV2,sourceId:string):WorldMemoryIngressEnvelopeV2{
    const delivery=envelope.delivery,number=delivery?.sourceRevisionNumber;
    const file=reservedFile(envelope.packet);
    if(!delivery||(!file&&number==null))return envelope;
    const life=this.db.prepare('SELECT generation,state,source_revision_number,content_revision FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(sourceId)as
      {generation:number;state:string;source_revision_number:number|null;content_revision:string}|undefined;
    if(life?.state!=='live'||delivery.generation>=life.generation)return envelope;
    // An unnumbered legacy file can be upgraded by its first numbered save.
    // Without a number only an exact replay of that legacy body is safe.
    if(number==null ? life.content_revision!==delivery.contentRevision || (life.source_revision_number??0)>0
      : life.source_revision_number===null ? !file : number<life.source_revision_number)return envelope;
    // The same submitted key may already have a completed receipt in an
    // earlier generation. Keep its history intact and key this acceptance
    // under the live generation. Old post-restore keys still resolve by delivery.
    const priorReceipt=file && this.db.prepare(`SELECT 1 FROM intel_world_memory_ingress_receipts
      WHERE idempotency_key=? AND source_id=? AND generation<?`).get(envelope.idempotencyKey,sourceId,life.generation);
    const idempotencyKey=priorReceipt?'wm-file-restore:'+sha256([envelope.idempotencyKey,life.generation]):envelope.idempotencyKey;
    return createWorldMemoryIngressEnvelope(envelope.packet,{producerId:envelope.producerId,originClass:envelope.originClass,
      requestedProjectionPolicy:envelope.requestedProjectionPolicy,idempotencyKey,
      sourceRevision:delivery.sourceRevision,sourceRevisionNumber:number,generation:life.generation});
  }

  /** An unchanged item sent again (F-412): its number is new, what it says is not. It costs one receipt and the new number
   * on the source's lifecycle row, so that a late delivery with an older number is still refused; the source, its text,
   * its kept copy, its record and their revisions stay as they are. Null when anything differs, or when the delivery needs
   * the full checks of ingestWorldMemoryEnvelopeV2 (another generation, an older number, a receipt under way). */
  private keptCaptureReceipt(envelope:WorldMemoryIngressEnvelopeV2,prior:WorldMemorySource,content:unknown){
    const delivery=envelope.delivery;
    if(!delivery||delivery.contentRevision===prior.contentHash||!sameCaptureAsKept(envelope,prior))return null;
    const copy=this.sourcePayloads.find(prior.id,'saved-file-'+prior.contentHash);
    if(!copy||this.sourcePayloads.contentHash(copy)!==sha256(payloadContent(content,JSON.stringify(content)).body))return null;
    const life=this.db.prepare('SELECT generation,state,source_revision_number FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(prior.id)as{generation:number;state:string;source_revision_number:number|null}|undefined;
    const number=delivery.sourceRevisionNumber??null,held=life?.source_revision_number??null;
    if(!life||life.state!=='live'||Number(life.generation)!==delivery.generation||(held!==null&&(number===null||number<held)))return null;
    const row=(this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE idempotency_key=?').get(envelope.idempotencyKey)
      ||this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE delivery_key=?').get(delivery.deliveryKey))as any;
    if(row&&(row.status!=='completed'||!['created','updated','reused'].includes(row.outcome)||
      row.delivery_key!==delivery.deliveryKey||row.idempotency_key!==envelope.idempotencyKey||
      row.source_id!==prior.id||row.source_revision_number!==number||row.content_revision!==delivery.contentRevision||
      row.policy_revision!==delivery.policyRevision||row.generation!==delivery.generation))return null;
    const at=nowIso();
    if(!row){
      this.db.prepare(`INSERT INTO intel_world_memory_ingress_receipts(id,idempotency_key,content_hash,producer_id,origin_class,projection_policy,status,source_ids_json,effect_counts_json,error_json,created_at,updated_at,delivery_key,source_id,content_revision,policy_revision,source_revision,source_revision_number,generation,outcome,attempt_count,processing_token)
        VALUES(?,?,?,?,?,?,'completed',?,'{"sources":0,"candidateObjects":0,"candidateRelations":0}',NULL,?,?,?,?,?,?,?,?,?,'reused',1,NULL)`)
        .run(id('wm_ingress'),envelope.idempotencyKey,delivery.contentRevision,delivery.producerId,delivery.originClass,delivery.projectionPolicy,stringify([prior.id]),at,at,delivery.deliveryKey,prior.id,delivery.contentRevision,delivery.policyRevision,delivery.sourceRevision,number,delivery.generation);
      if(number!==held)this.db.prepare('UPDATE intel_world_memory_source_lifecycle SET source_revision_number=?,updated_at=? WHERE source_id=?').run(number,at,prior.id);
    }
    const receipt=this.worldMemoryIngressReceiptFromRow(this.db.prepare('SELECT * FROM intel_world_memory_ingress_receipts WHERE idempotency_key=?').get(envelope.idempotencyKey));
    // A record whose projection failed earlier is completed; a finished one is only read.
    const objectId=(this.db.prepare("SELECT o.id FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND json_extract(o.metadata_json,'$.librarySourceRevision')=? AND o.canonical_key=? LIMIT 1").get(prior.id,prior.contentHash,'source-record:'+prior.id)as{id:string}|undefined)?.id
      ??this.projectLibrarySource(prior.id)?.id;
    return {replayed:Boolean(row),outcome:'reused' as const,receipt,result:this.worldMemoryIngestResultForSource(prior.id)||undefined,objectId};
  }

  /** A record made from other records (a prediction, evidence pack, report, note,
   * Lens finding) has recorded links to them, so a map opens at what it used. The
   * link states lineage only. A link the owner removed is not added again. */
  linkRecordParents(objectId:string):number{
    const object=this.getWorldMemoryObject(objectId);
    if(!object)return 0;
    const parents=Array.isArray(object.metadata.parentRecords)?object.metadata.parentRecords as Array<{objectId?:unknown;revision?:unknown}>:[];
    const originSourceId=String(object.metadata.originSourceId||'')||undefined;
    let added=0;
    for(const parent of parents.slice(0,40)){
      const target=typeof parent?.objectId==='string'?this.resolveWorldMemoryObjectIdentity({objectId:parent.objectId})?.objectId||parent.objectId:'';
      if(!target||target===objectId||this.db.prepare("SELECT 1 FROM intel_world_memory_relations WHERE source_object_id=? AND target_object_id=? AND relation_type='derived_from'").get(objectId,target))continue;
      if(!this.db.prepare("SELECT 1 FROM intel_world_memory_objects WHERE id=? AND deleted_at IS NULL AND review_status!='rejected' AND COALESCE(quarantine_status,'clear')='clear'").get(target))continue;
      this.upsertWorldMemoryRelation({sourceObjectId:objectId,targetObjectId:target,relationType:'derived_from',originSourceId,
        description:'This record was made from the linked record. The link does not corroborate either one.',
        evidence:[{text:'Recorded parent'+(Number.isFinite(Number(parent.revision))?' at revision '+Number(parent.revision):'')+'.'}],
        metadata:{basis:'record_parent',confidenceOrigin:'unassessed'}});
      added++;
    }
    return added;
  }

  /** Earlier records get the same links, a few for each quiet pass. The pass
   * moves on past a record whose parents are all gone. */
  private earlierParentCursor='';
  linkEarlierRecordParents(limit=20):number{
    // Made at the first quiet moment, not at start-up: it reads every record once. A withdrawal uses it from then on.
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_wm_objects_parents ON intel_world_memory_objects(id) WHERE json_extract(metadata_json,'$.parentRecords') IS NOT NULL");
    const rows=this.db.prepare(`SELECT o.id FROM intel_world_memory_objects o INDEXED BY idx_wm_objects_parents WHERE o.id>? AND json_extract(o.metadata_json,'$.parentRecords') IS NOT NULL AND o.deleted_at IS NULL
      AND o.canonical_key LIKE 'source-record:%' AND NOT EXISTS(SELECT 1 FROM intel_world_memory_relations r WHERE r.source_object_id=o.id AND r.relation_type='derived_from') ORDER BY o.id LIMIT ?`).all(this.earlierParentCursor,limit) as Array<{id:string}>;
    this.earlierParentCursor=rows.length<limit?'':rows[rows.length-1].id;
    return rows.reduce((total,row)=>{try{return total+this.linkRecordParents(row.id);}catch{return total;}},0);
  }

  /** One small batch of both, for a quiet moment (serveApplication.ts). */
  fillEarlierRecords(limit=10):{links:number;texts:number;complete:boolean}{
    const links=this.linkEarlierRecordParents(limit),texts=this.giveEarlierRecordsText(limit);
    return {links,texts,complete:this.earlierParentCursor===''&&this.recordTextCursor===null};
  }

  /** Earlier records whose saved fields say something but whose text was left empty get it once (appRecordText). */
  private recordTextCursor:string|null='source-record:';
  giveEarlierRecordsText(limit=20):number{
    if(this.recordTextCursor===null)return 0;
    // "+" keeps the planner on the canonical_key range. With the plain columns it read every live record for each batch
    // (3.7 s on a 96,000-record store, the pause seen during quiet maintenance).
    const rows=this.db.prepare(`SELECT canonical_key,json_extract(metadata_json,'$.originSourceId') source_id FROM intel_world_memory_objects WHERE canonical_key>? AND canonical_key<'source-record;'
      AND description='' AND +deleted_at IS NULL AND review_status!='rejected' AND +kind IN ('evidence','source','dataset') ORDER BY canonical_key LIMIT ?`).all(this.recordTextCursor,limit) as Array<{canonical_key:string;source_id:string|null}>;
    this.recordTextCursor=rows.length<limit?null:rows[rows.length-1].canonical_key;
    let given=0;
    for(const row of rows)try{if(row.source_id&&this.projectLibrarySource(row.source_id)?.description)given++;}catch{/* left as it is; the record itself is unchanged */}
    return given;
  }

  /** Client captures that are not app_data records: retain the source, then give
   * it its one canonical record (F-083). The retained source does not depend on
   * the projection; a failed projection is completed by the Library backfill. */
  retainSourceCapture(envelope:WorldMemoryIngressEnvelopeV2){
    if(envelope.packet.sourceApp==='notepad-notes'&&envelope.packet.scopeKey?.startsWith('notepad-note:'))throw Object.assign(Error('Use the Notepad snapshot owner.'),{statusCode:403});
    const result=this.ingestWorldMemoryEnvelopeV2(envelope,{clientSubmission:true});
    if(!result.result)return result;
    try{
      const object=this.projectLibrarySource(result.result.source.id);
      return object?{...result,objectId:object.id}:result;
    }catch{return result;}
  }

  private legacyDossierSourceId(sourceId:string){
    return isLegacyDossierSource({id:sourceId})||Boolean(this.db.prepare(
      "SELECT 1 FROM intel_world_memory_sources WHERE id=? AND (scope_key='legacy-dossier' OR json_type(metadata_json,'$.legacyDossierArchive') IS NOT NULL OR json_type(metadata_json,'$.legacyDossierDigest') IS NOT NULL)"
    ).get(sourceId));
  }

  /** Retain a private legacy archive on explicit local request. The neutral
   * receipt enters normal ingress; the encrypted body never enters extraction. */
  retainLegacyDossierArchive(raw:unknown):LegacyDossierReceipt{
    const denied=(message='The private dossier archive could not be verified.',statusCode=409)=>Object.assign(Error(message),{statusCode});
    const request=legacyDossierRequestSchema.safeParse(raw);
    if(!request.success)throw denied(undefined,400);
    const {packet,archive}=request.data,revision=packet.metadata.sourceRevisionNumber,digest=archive.sha256,sourceId=packet.id;
    if(Buffer.byteLength(archive.body)>LEGACY_DOSSIER_ARCHIVE_MAX_BYTES||
       packet.metadata.legacyDossierDigest!==digest||packet.metadata.sourceRevision!==digest||sha256(archive.body)!==digest)
      throw denied(undefined,400);
    let parsed:unknown;try{parsed=JSON.parse(archive.body);}catch{throw denied(undefined,400);}
    const body=legacyDossierArchiveBodySchema.safeParse(parsed);
    if(!body.success||JSON.stringify(body.data)!==archive.body||
      JSON.stringify(JSON.parse(serializeWorldMemoryCapture(body.data)))!==archive.body)
      throw denied(undefined,400);
    if(!this.worldMemoryKey)throw denied('The Memory encryption key is unavailable. The dossier was not archived.',503);
    const namespace=legacyDossierArchiveNamespace(digest);
    return this.db.transaction(()=>{
      const policyOf=(source:WorldMemorySource)=>source.metadata.policyEnvelope as
        (SourcePolicy&{version?:number;approvedBy?:string})|undefined;
      const exactPolicy=(source:WorldMemorySource)=>{
        const policy=policyOf(source),expiry=sourcePolicyExpiry(policy);
        return source.id===sourceId&&source.sourceApp==='report-studio'&&source.sourceKind==='intel_run'&&
          source.scopeKey==='legacy-dossier'&&source.sensitivity==='restricted'&&source.encryptionState==='encrypted'&&
          !source.deletedAt&&source.quarantineStatus==='clear'&&source.metadata.privateTurn===true&&source.metadata.legacyDossierArchive===1&&
          policy?.version===1&&policy.approvedBy==='server_policy_v1'&&policy.scope==='legacy-dossier'&&policy.sensitivity==='restricted'&&
          policy.retention==='1_year'&&policy.exportPolicy==='prohibited'&&policy.modelProcessing==='prohibited'&&
          policy.piiClassification==='possible'&&Array.isArray(policy.allowedApplications)&&policy.allowedApplications.length===1&&
          policy.allowedApplications[0]==='report-studio'&&!!policy.approvedAt&&Number.isFinite(Date.parse(policy.approvedAt))&&
          !!expiry&&Date.parse(expiry)>Date.now()&&!!policy.expiresAt&&Number.isFinite(Date.parse(policy.expiresAt))&&
          Number.isFinite(Date.parse(source.createdAt))&&Date.parse(expiry)<=Date.parse(source.createdAt)+365*86_400_000+1000;
      };
      type Lifecycle={state:string;generation:number;content_revision:string;policy_revision:string;source_revision:string|null;source_revision_number:number|null};
      const lifecycle=()=>this.db.prepare('SELECT state,generation,content_revision,policy_revision,source_revision,source_revision_number FROM intel_world_memory_source_lifecycle WHERE source_id=?').get(sourceId) as Lifecycle|undefined;
      const verifiedSource=(source:WorldMemorySource,life:Lifecycle|undefined)=>{
        const held=source.metadata.worldMemoryDelivery as Record<string,unknown>|undefined;
        return exactPolicy(source)&&source.originClass==='app_snapshot'&&source.projectionPolicy==='observations_only'&&
          !!life&&life.state==='live'&&Number.isSafeInteger(life.generation)&&life.generation>=0&&
          // A prototype's one-year deadline was derived from approval. Only pass
          // the source identity here, never re-inherit its resolved policy via metadata.
          approvedPolicyRevision({sourceApp:source.sourceApp,scopeKey:source.scopeKey,sensitivity:source.sensitivity},policyOf(source) as import('../../../types/worldMemory').WorldMemoryPolicyEnvelope,life.policy_revision)===life.policy_revision&&
          typeof source.metadata.legacyDossierDigest==='string'&&/^[a-f0-9]{64}$/.test(source.metadata.legacyDossierDigest)&&
          typeof source.metadata.sourceRevisionNumber==='number'&&Number.isSafeInteger(source.metadata.sourceRevisionNumber)&&source.metadata.sourceRevisionNumber>=0&&life.source_revision_number===source.metadata.sourceRevisionNumber&&
          source.title==='Legacy dossier archive'&&source.contentHash===worldMemoryContentHash(legacyDossierArchivePacket(sourceId.slice(LEGACY_DOSSIER_ARCHIVE_PREFIX.length),source.metadata.sourceRevisionNumber,source.metadata.legacyDossierDigest))&&
          life.source_revision===source.metadata.legacyDossierDigest&&source.metadata.sourceRevision===life.source_revision&&
          source.contentHash===life.content_revision&&held?.schemaVersion===1&&held.producerId==='legacy-client-bridge'&&held.originClass==='app_snapshot'&&
          held.projectionPolicy==='observations_only'&&held.contentRevision===life.content_revision&&held.policyRevision===life.policy_revision&&
          held.sourceRevision===life.source_revision&&held.sourceRevisionNumber===life.source_revision_number&&held.generation===life.generation;
      };
      // Verify the encryption of the stored body (also its bounded compression base),
      // not merely the source's encryption label. Never expose these owner-only bytes.
      const readExact=(name:string,hash:string)=>{
        const row=this.sourcePayloads.find(sourceId,name);
        if(!row)return false;
        if(row.sha256!==hash||row.content_text!==null)throw denied('The stored private archive was not verified.');
        let stored=row;
        for(let depth=0;;depth++){
          if(depth>3||stored.source_id!==sourceId||stored.content_text!==null||
             (stored.body_in!=='same'&&(!stored.content_iv||!stored.content_tag||(!stored.content_ciphertext&&!stored.body_z))))
            throw denied('The stored private archive was not verified as encrypted.');
          if(!stored.body_of)break;
          const base=this.sourcePayloads.byId(stored.body_of);
          if(!base)throw denied('The stored private archive was incomplete.');
          stored=base;
        }
        if(sha256(this.sourcePayloads.text(row))!==hash)throw denied('The stored private archive edition changed.');
        return true;
      };
      const existing=this.getWorldMemorySourceForWrite(sourceId),prior=lifecycle();
      const existingDigest=existing?.metadata.legacyDossierDigest;
      let generation=0,expiresAt=new Date(Date.now()+365*86_400_000).toISOString(),existingEdition=false;
      if(existing){
        if(!verifiedSource(existing,prior)||!prior||typeof existingDigest!=='string')
          throw denied('This archive is no longer available under its original private policy.');
        if(prior.source_revision_number===null||revision<prior.source_revision_number||
           revision===prior.source_revision_number&&digest!==existingDigest)
          throw denied('The saved dossier edition changed. Reopen the current report before archiving.');
        // An incomplete or withdrawn archival edition must not be silently repaired.
        if(!readExact(legacyDossierArchiveNamespace(existingDigest),existingDigest)&&
           !readExact(LEGACY_DOSSIER_FIXED_NAMESPACE,existingDigest))
          throw denied('The current private archive body is unavailable.');
        existingEdition=revision===prior.source_revision_number;
        generation=prior.generation;
        expiresAt=sourcePolicyExpiry(policyOf(existing))!;
      }else if(prior){
        throw denied('The archive was retired. It cannot be recreated by retrying a saved report.');
      }
      // Preserve the first retention deadline across edits and exact retries.
      const effective={...packet,policy:{...packet.policy,expiresAt}};
      const envelope=createWorldMemoryIngressEnvelope(effective,{generation});
      const expected=envelope.delivery!;
      const retained=this.ingestWorldMemoryEnvelopeV2(envelope,registerDossierArchive);
      const receipt=retained.receipt;
      if(receipt.status!=='completed'||!retained.result||['stale','superseded','revoked'].includes(retained.outcome||receipt.outcome)||
         receipt.idempotencyKey!==envelope.idempotencyKey||receipt.deliveryKey!==expected.deliveryKey||receipt.sourceId!==sourceId||
         receipt.contentRevision!==expected.contentRevision||receipt.policyRevision!==expected.policyRevision||
         receipt.sourceRevision!==digest||receipt.sourceRevisionNumber!==revision||receipt.generation!==generation)
        throw denied('The current private archive receipt was not confirmed.',receipt.status==='processing'?503:409);
      const source=this.getWorldMemorySourceForWrite(sourceId),current=lifecycle();
      if(!source||!verifiedSource(source,current)||!current||source.metadata.legacyDossierDigest!==digest||
         current.source_revision_number!==revision||current.generation!==generation||
         current.content_revision!==expected.contentRevision||current.policy_revision!==expected.policyRevision||
         sourcePolicyExpiry(policyOf(source))!==expiresAt)
        throw denied('The private archive edition changed.');
      if(!readExact(namespace,digest)){
        // Legacy single-namespace copies migrate only from a confirmed exact
        // current body. The request above supplies the same complete content.
        if(existingEdition&&!readExact(LEGACY_DOSSIER_FIXED_NAMESPACE,digest))
          throw denied('The private archive receipt has no current body.');
        this.sourcePayloads.keep(sourceId,namespace,body.data,archive.body,nowIso());
      }
      if(!readExact(namespace,digest))throw denied('Memory could not confirm the complete private archive.');
      return {status:'confirmed',sourceId,revision,digest,receiptId:receipt.id,deliveryKey:expected.deliveryKey,
        contentRevision:expected.contentRevision,policyRevision:expected.policyRevision,generation,expiresAt};
    })();
  }

  /** A retained app snapshot or source-only feature capture is one
   * source-backed record, never an inferred person/event. Replays update its
   * existing canonical ID. Capture kinds follow SOURCE_CAPTURE_RECORD_TYPES. */
  projectLibrarySource(sourceId:string) {
    const source=this.getWorldMemorySourceById(sourceId);
    if(isLegacyDossierSource(source))return null;
    if(!source||source.deletedAt||source.quarantineStatus!=='clear')return null;
    const appData=source.sourceKind==='app_data'&&(source.sourceApp==='files'||source.metadata.adapterContract==='unified-memory-adapter/v1');
    const captureType=appData?null:sourceCaptureRecordType(source);
    if(!appData&&!captureType)return null;
    // Another owner already projected this source (inferred objects, news, research).
    if(captureType&&this.db.prepare("SELECT 1 FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND NOT (o.kind IN ('evidence','source','dataset') AND o.canonical_key=?) LIMIT 1").get(sourceId,'source-record:'+sourceId))return null;
    // No membership fallback for Files. Reprojection must preserve a merged,
    // removed or quarantined identity even outside an ordinary adapter save.
    const existing=appData&&source.sourceApp==='files'?fileProjectionOwner(this.db,sourceId):
      this.db.prepare("SELECT o.* FROM intel_world_memory_object_sources os JOIN intel_world_memory_objects o ON o.id=os.object_id WHERE os.source_id=? AND o.kind IN ('evidence','source','dataset') ORDER BY o.canonical_key=? DESC,o.created_at,o.id LIMIT 1").get(sourceId,'source-record:'+sourceId)as any;
    if(existing===false)return null;
    if(existing&&(existing.deleted_at||existing.review_status==='rejected'||existing.quarantine_status!=='clear'))return null;
    const first=this.db.prepare('SELECT * FROM intel_world_memory_chunks WHERE source_id=? ORDER BY chunk_index LIMIT 1').get(sourceId)as any;
    const text=first?this.decryptWorldMemoryText(first):'';
    let payload:any=this.readStructuredMemoryPayload(sourceId,'saved-file-'+source.contentHash);try{payload ||=JSON.parse(text);}catch{/* Text snapshots remain readable source spans. */}
    const content=payload?.content||payload?.data||payload;
    const data=content?.data||content?.payload||content;
    const title=captureType||(source.sourceApp==='files'&&source.metadata.adapterContract==='unified-memory-adapter/v1')?source.title:[content?.name,content?.title,data?.title,data?.name,source.title].find(value=>typeof value==='string'&&value.trim())||source.title;
    const description=captureType
      ?[data?.summary,data?.description,source.metadata.summary,sourceCaptureSummary(text)].find(value=>typeof value==='string'&&value.trim())||''
      :[data?.summary,data?.description,data?.contentSnippet,typeof data==='string'?data:'',text.startsWith('{')?'':text].find(value=>typeof value==='string'&&value.trim())||'';
    const current=existing?this.worldObjectFromRow(existing):null;
    const said=captureType||description?'':appRecordText(String(appMemoryRecordType(source.metadata.recordType)||(source.sourceApp==='files'?'saved_file':'app_snapshot')),payload);
    // The same revision is projected again only to give it the text it never had.
    if(current?.metadata.librarySourceRevision===source.contentHash&&!(said&&!current.description))return current;
    // Feature-declared record type, accepted only from the shared contract table;
    // the server owns the canonical kind. Unknown types stay generic snapshots.
    const declaredType=captureType||appMemoryRecordType(source.metadata.recordType);
    const recordType={subtype:declaredType||(source.sourceApp==='files'?'saved_file':'app_snapshot'),kind:APP_MEMORY_RECORD_TYPES[declaredType||(source.sourceApp==='files'?'saved_file':'app_snapshot')].kind as WorldMemoryObjectKind,labels:normalizeMemoryRecordLabels(source.metadata.recordLabels)};
    // An app record with an unreadable title is still kept, under its type's name: a paused save resends the same packet, so refusing it never clears.
    const label=String(title).slice(0,220),named=!appData||sanitizeWorldMemoryLabel(label,220,{allowAttributedQuote:recordType.kind==='evidence'})?label
      :recordType.subtype==='search_history'&&data?.featureLabel?'Long search in '+String(data.featureLabel).slice(0,60):APP_MEMORY_RECORD_TYPES[recordType.subtype as keyof typeof APP_MEMORY_RECORD_TYPES].label;
    const result=this.commitWorldMemoryPromotionBatch({producerId:'library-source-project',originSourceId:sourceId,idempotencyKey:'library-source:'+sha256({sourceId,revision:source.contentHash,...(said?{text:APP_RECORD_TEXT_VERSION}:{})}),objects:[{clientRef:'record',object:{...(current||{}),canonicalKey:current?.canonicalKey||'source-record:'+sourceId,kind:recordType.kind,subtype:recordType.subtype,displayLabel:named,description:String(description||said).slice(0,20000),sensitivity:source.sensitivity,projectId:source.projectId,datasetId:source.datasetId,epistemicClass:'application_snapshot',metadata:{sourceApp:source.sourceApp,originSourceId:sourceId,sourceKind:source.sourceKind,...(source.metadata.parentRecords?{parentRecords:source.metadata.parentRecords}:{}),...(source.metadata.linkedSituationAlert===true?{linkedSituationAlert:true}:{}),...(appData?{payloadNamespace:'saved-file-'+source.contentHash}:{sourceCapture:true}),...(source.metadata.retainedPayloadOriginalId?{retainedPayloadOriginalId:source.metadata.retainedPayloadOriginalId}:{}),librarySourceRevision:source.contentHash,appDataId:source.metadata.appDataId,recordType:recordType.subtype,...(recordType.labels.length?{labels:recordType.labels}:{}),...(source.sourceApp==='files'?{savedFile:true}:{}),...(source.metadata.originalId||content?.originalId||data?.originalId?{originalId:source.metadata.originalId||content?.originalId||data.originalId}:{}),...(Array.isArray(source.metadata.originalIds)?{originalIds:source.metadata.originalIds}:{})}}}],relations:[]},{clientSubmission:false});
    return result.objects[0]?.object||null;
  }

  /** Read-only, for the read worker: these scans took 1.6-10 s on the operator's data, and on the
   * main thread they stalled every other request. Applying a plan only writes what it names. */
  planLibraryReconcile(limit=20,withCoverage=true) {
    const {originals,attached}=this.originalsWithoutRecord();
    const rows=this.db.prepare("SELECT s.id FROM intel_world_memory_sources s INDEXED BY idx_world_memory_sources_live_summary WHERE s.source_kind='app_data' AND s.source_app='files' AND s.deleted_at IS NULL AND s.quarantine_status='clear' AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.source_id=s.id) ORDER BY s.updated_at DESC,s.id LIMIT ?").all(Math.min(20,Math.max(1,limit))+1)as{id:string}[];
    const kinds=Object.entries(SOURCE_CAPTURE_RECORD_TYPES).filter(([,type])=>type).map(([kind])=>kind);
    const captureRows=this.db.prepare(`SELECT s.id FROM intel_world_memory_sources s INDEXED BY idx_world_memory_sources_live_summary WHERE s.source_kind IN (${kinds.map(()=>'?').join(',')}) AND s.sensitivity IN (${SOURCE_CAPTURE_SENSITIVITIES.map(()=>'?').join(',')}) AND s.deleted_at IS NULL AND COALESCE(s.quarantine_status,'clear')='clear' AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.source_id=s.id) ORDER BY s.updated_at DESC,s.id LIMIT ?`).all(...kinds,...SOURCE_CAPTURE_SENSITIVITIES,Math.min(20,Math.max(1,limit))+1)as{id:string}[];
    return {originals,attached,rows,captureRows,...(withCoverage?{sourceOnly:this.sourceOnlyCoverage()}:{})};
  }

  /** The newest saved files that no record holds, at most 21, and the files found to be part of another record (an upload
   * read by Analytics). Until 22 Dec 2026 each of the 500 files searched the metadata of every record for itself, at each
   * first opening of Unified Files. Now a file with a record of its own is one index lookup, and a file of another record
   * is remembered (`attached`, a maintenance marker that the apply step writes). One pass over the records changed since
   * the oldest file left was kept looks for the rest: a record cannot have named a file before that. */
  private originalsWithoutRecord(): {originals:{metadata:string}[];attached:string[]} {
    if(!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_originals'").get())return {originals:[],attached:[]};
    // F-019: eligibility is filtered before the limit. Trashed originals and withdrawn or
    // quarantined references used to fill the 20-row window and hide older eligible files.
    const waiting=this.db.prepare(`SELECT f.id,f.metadata,COALESCE(json_extract(f.metadata,'$.createdAt'),'') keptAt FROM workspace_originals f
        WHERE json_valid(f.metadata) AND json_extract(f.metadata,'$.trashedAt') IS NULL
          AND json_extract(f.metadata,'$.role') IS NULL
          AND NOT EXISTS(SELECT 1 FROM intel_world_memory_objects o WHERE o.canonical_key='source-record:wm_original:'||f.id)
          AND NOT EXISTS(SELECT 1 FROM intel_world_memory_sources s WHERE s.id='wm_original:'||f.id AND (s.deleted_at IS NOT NULL OR COALESCE(s.quarantine_status,'clear')<>'clear'))
          AND json_extract(f.metadata,'$.mapParent') IS NULL
          AND (EXISTS(SELECT 1 FROM intel_world_memory_sources WHERE id='wm_original:'||f.id)
            OR (NOT EXISTS(SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id='wm_original:'||f.id)
              AND NOT EXISTS(SELECT 1 FROM intel_world_memory_tombstones WHERE former_source_id='wm_original:'||f.id)))
          AND f.id NOT IN (SELECT value FROM json_each(?))
        ORDER BY f.rowid DESC`).all(this.attachedOriginals()) as Array<{id:string;metadata:string;keptAt:string}>;
    if(!waiting.length)return {originals:[],attached:[]};
    const since=waiting.reduce((oldest,file)=>file.keptAt<oldest?file.keptAt:oldest,waiting[0].keptAt),named=new Set<string>();
    const holds=(scope:string)=>`SELECT json_extract(o.metadata_json,'$.originalId') one,json_extract(o.metadata_json,'$.retainedPayloadOriginalId') body,json_extract(o.metadata_json,'$.originalIds') many
      FROM intel_world_memory_objects o ${scope} AND instr(o.metadata_json,'riginalId')>0`;
    for(const scope of ['INDEXED BY idx_world_memory_objects_live_updated WHERE o.deleted_at IS NULL AND o.updated_at>=?','INDEXED BY idx_world_memory_objects_deleted WHERE o.deleted_at IS NOT NULL AND o.updated_at>=?'])
      for(const row of this.db.prepare(holds(scope)).iterate(since) as Iterable<{one:string|null;body:string|null;many:string|null}>){
        if(row.one)named.add(row.one);if(row.body)named.add(row.body);
        for(const id of parseJson<unknown[]>(row.many,[]))if(typeof id==='string')named.add(id);
      }
    return {originals:waiting.filter(file=>!named.has(file.id)).slice(0,21).map(({metadata})=>({metadata})),attached:waiting.filter(file=>named.has(file.id)).map(file=>file.id)};
  }
  private attachedOriginals() {
    const table=this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel_maintenance_markers'").get();
    return (table&&(this.db.prepare("SELECT value FROM intel_maintenance_markers WHERE key='originalsOfOtherRecords'").get() as {value:string}|undefined)?.value)||'[]';
  }

  reconcileLibrarySources(limit=20,provided?:ReturnType<IntelRuntimeStore['planLibraryReconcile']>) {
    const plan=provided||this.planLibraryReconcile(limit,false);
    // At most as many IDs as files are kept (500); a file deleted for good leaves its ID until the next write.
    if(plan.attached.length)this.setMaintenanceMarker('originalsOfOtherRecords',JSON.stringify([...new Set([...plan.attached,...parseJson<string[]>(this.attachedOriginals(),[])])].slice(0,1000)));
    let linkedFiles=0,originalsRemain=false;
    const failedOriginals:string[]=[];
    {
      const originals=plan.originals;
      originalsRemain=originals.length>20;
      for(const row of originals.slice(0,20)){
        // One unreadable original is reported; it must not stop the others.
        let fileId='';
        try{
          const file=JSON.parse(row.metadata);fileId=String(file.id||'');
          const sourceId='wm_original:'+file.id,prior=this.getWorldMemorySourceById(sourceId);
          // A worker's plan may predate a deletion or a change of role.
          if(!this.db.prepare(`SELECT 1 FROM workspace_originals f
            WHERE f.id=? AND f.metadata=? AND f.sha256=? AND f.bytes=?
            AND json_extract(f.metadata,'$.trashedAt') IS NULL
            AND json_extract(f.metadata,'$.role') IS NULL
            AND json_extract(f.metadata,'$.mapParent') IS NULL
            AND (EXISTS(SELECT 1 FROM intel_world_memory_sources WHERE id='wm_original:'||f.id AND deleted_at IS NULL AND quarantine_status='clear')
              OR (NOT EXISTS(SELECT 1 FROM intel_world_memory_sources WHERE id='wm_original:'||f.id)
                AND NOT EXISTS(SELECT 1 FROM intel_world_memory_source_lifecycle WHERE source_id='wm_original:'||f.id)
                AND NOT EXISTS(SELECT 1 FROM intel_world_memory_tombstones WHERE former_source_id='wm_original:'||f.id)))`)
            .get(fileId,row.metadata,file.sha256,file.bytes))continue;
          if(!prior)this.ingestWorldMemoryEnvelopeV2({schemaVersion:2,producerId:'research-source-retain',originClass:'raw_observation',idempotencyKey:'original-reference:'+file.id,packet:{id:sourceId,title:file.name,sourceApp:'files',sourceKind:'app_data',scopeKey:'retained-original:'+file.id,sensitivity:'internal',text:JSON.stringify({content:{name:file.name,originalId:file.id},description:'Uploaded source file. Original bytes are retained with their content hash.'}),metadata:{originalId:file.id,mimeType:file.mimeType,sha256:file.sha256,bytes:file.bytes,policyDefaults:file.buildingView?['retention','piiClassification']:['retention','exportPolicy','modelProcessing','piiClassification']},policy:buildingImportPolicy(file.buildingView)}},registerOriginal);
          if(this.projectLibrarySource(sourceId))linkedFiles++;
        }catch{failedOriginals.push(fileId||'unreadable-metadata');}
      }
    }
    const rows=plan.rows;
    const objects=rows.slice(0,limit).map(row=>this.projectLibrarySource(row.id)).filter(Boolean);
    // F-083 backfill: earlier source-only captures of projected kinds, bounded
    // per call. A capture that fails to project is reported, not retried in a loop.
    const captureRows=plan.captureRows;
    const failedCaptures:string[]=[];
    const captures=captureRows.slice(0,limit).map(row=>{
      try{return this.projectLibrarySource(row.id);}catch{failedCaptures.push(row.id);return null;}
    }).filter(Boolean);
    const hasMore=rows.length>limit||(captureRows.length>limit&&captures.length>0)||(originalsRemain&&linkedFiles>0);
    const sourceOnly=hasMore?undefined:provided?provided.sourceOnly:this.sourceOnlyCoverage();
    return {objects:[...objects,...captures],linkedFiles,failedCaptures,failedOriginals,hasMore,...(sourceOnly?{sourceOnly}:{})};
  }

  /** Live sources that no canonical record reaches (no object link and no
   * promoted news projection), by kind and sensitivity, each with its explicit
   * disposition. Before F-002 these were reachable only through the retired
   * 384-d recall; the count is the coverage receipt for migrations. */
  sourceOnlyCoverage() {
    const rows=this.db.prepare(`SELECT s.source_kind kind,s.sensitivity sensitivity,COUNT(*) count FROM intel_world_memory_sources s INDEXED BY idx_world_memory_sources_live_summary
      WHERE s.deleted_at IS NULL AND COALESCE(s.quarantine_status,'clear')='clear'
        AND NOT EXISTS(SELECT 1 FROM intel_world_memory_object_sources os WHERE os.source_id=s.id)
        AND NOT EXISTS(SELECT 1 FROM intel_news_memory_projections p WHERE p.world_memory_source_id=s.id AND p.status='projected' AND p.promoted_at IS NOT NULL)
      GROUP BY s.source_kind,s.sensitivity ORDER BY count DESC`).all() as {kind:string;sensitivity:string;count:number}[];
    const disposition=(row:{kind:string;sensitivity:string})=>{
      if(!(row.kind in SOURCE_CAPTURE_RECORD_TYPES))return 'unassigned';
      if(SOURCE_CAPTURE_RECORD_TYPES[row.kind]===null)return 'other-owner';
      return SOURCE_CAPTURE_SENSITIVITIES.includes(row.sensitivity)?'awaiting-backfill':'awaiting-grant-lineage';
    };
    const groups=rows.map(row=>({...row,count:Number(row.count),disposition:disposition(row)}));
    return {total:groups.reduce((sum,row)=>sum+row.count,0),groups};
  }


  /** Host-owned research retention: source and unreviewed projection commit together. */
  commitResearchMemoryRecord(input: {
    identity: string; contentHash: string; kind: 'source' | 'analysis';
    packet: WorldMemoryIngestRequest; object: WorldMemoryPromotionBatchRequest['objects'][number]['object'];
    relations: WorldMemoryPromotionBatchRequest['relations'];
    verifyParents?: () => boolean;
    privateOriginal?: { namespace: string; body: unknown };
    sportsObservation?:unknown;
    /** An analysis's complete answer as written (its visuals, images and research view), kept under the analysis's own
     * source so its policy, withdrawal and restore govern it. The description stays prose for search and reads. */
    analysisBody?: { namespace: string; body: unknown };
  }) {
    if (!/^[a-f0-9]{64}$/.test(input.identity) || !/^[a-f0-9]{64}$/.test(input.contentHash) || input.relations.length > 200)
      throw Error('Invalid bounded research retention record.');
    return this.db.transaction(() => {
      if (input.verifyParents && !input.verifyParents()) return null;
      const producerId = input.kind === 'source' ? 'research-source-retain' : 'research-analysis-retain';
      const key = 'research:' + input.identity.slice(0, 32) + ':' + input.contentHash;
      const receipt = this.getWorldMemoryIngressReceipt(key);
      const source = receipt?.status === 'completed' ? receipt : this.ingestWorldMemoryEnvelopeV2({
        schemaVersion: 2, idempotencyKey: key, producerId,
        originClass: input.kind === 'source' ? 'raw_observation' : 'model_extraction', packet: input.packet,
      }, { clientSubmission: false }).receipt;
      const sourceId = source.sourceId || source.sourceIds[0];
      if (!sourceId) throw Error('Research retention did not return a source receipt.');
      if(input.sportsObservation){
        if(input.kind!=='source')throw Error('An observation must belong to its source.');
        this.retainStructuredMemoryPayload(sourceId,sportsObservationNamespace,input.sportsObservation);
      }
      if (input.privateOriginal) {
        if (input.kind !== 'source' || input.packet.policy?.exportPolicy !== 'prohibited') throw Error('Private originals require their own non-exportable research source.');
        this.retainLargeMemoryPayload(sourceId, input.privateOriginal.namespace, input.privateOriginal.body);
      }
      if (input.analysisBody) {
        if (input.kind !== 'analysis') throw Error('Only an analysis keeps an answer body.');
        this.retainLargeMemoryPayload(sourceId, input.analysisBody.namespace, input.analysisBody.body);
      }
      return this.commitWorldMemoryPromotionBatch({
        idempotencyKey: key + ':object', producerId: 'research-retention-project', originSourceId: sourceId,
        objects: [{ clientRef: 'record', object: input.object }], relations: input.relations,
      }, { clientSubmission: false });
    }).immediate();
  }

  documentAuthority(reads:Parameters<typeof deskDocumentAuthority>[2],vault:Parameters<typeof deskDocumentAuthority>[3]){
    return deskDocumentAuthority(this.db,this,reads,vault);
  }

  sportsWriteBase(key:string, slot:SportsSlot, hash:string, requestedAt:string) {
    return sportsWriteBase(this.db,key,slot,hash,requestedAt);
  }

  sportsSection(key:string, slot:SportsSlot) {
    return sportsHead(this.db,key,slot);
  }

  commitWorldMemoryPromotionBatch(
    input: WorldMemoryPromotionBatchRequest,
    options: { clientSubmission?: boolean; sportsSection?:SportsSection } = {},
  ): WorldMemoryPromotionBatchResult {
    const idempotencyKey = String(input.idempotencyKey || '').trim();
    if (!idempotencyKey || idempotencyKey.length > 180) throw Object.assign(new Error('A bounded promotion idempotencyKey is required.'), { statusCode: 400 });
    const policy = options.clientSubmission === false
      ? getWorldMemoryProducerPolicy(input.producerId)
      : assertWorldMemoryProducerMaySubmitFromClient(input.producerId);
    if (policy.projectionPolicy !== 'promote_reviewed') throw Object.assign(new Error('Producer is not authorized for promotion batches.'), { statusCode: 403 });
    const sports = options.sportsSection;
    if (sports && (options.clientSubmission!==false || policy.producerId!=='sports-desk-project' || !input.originSourceId
      || input.objects.length!==1 || input.objects[0].object.canonicalKey!==sports.key)) throw sectionUnavailable();
    const sportsProvenance = sports && validateSportsSection(this.db, input.originSourceId!,sports);
    const payloadHash = sha256(sports ? { input, sports } : input);
    const existing = this.db.prepare('SELECT * FROM intel_world_memory_staging_batches WHERE idempotency_key = ?').get(idempotencyKey) as any;
    if (existing?.payload_hash && existing.payload_hash !== payloadHash) {
      throw Object.assign(new Error('Promotion idempotency key was already used for different content.'), { statusCode: 409 });
    }
    if (existing?.status === 'completed') {
      return { ...(parseJson(stagingBatchResult(this.db, existing), {}) as WorldMemoryPromotionBatchResult), replayed: true };
    }
    if (input.expectedGraphRevision != null && input.expectedGraphRevision !== this.getWorldMemoryGraphRevision()) {
      throw Object.assign(new Error('World Memory graph changed before promotion commit.'), {
        statusCode: 409,
        detail: { code: 'graph_revision_conflict', currentGraphRevision: this.getWorldMemoryGraphRevision() },
      });
    }
    assertWorldMemoryWriteEffectsWithinBudget(policy, {
      sources: 0,
      candidateObjects: input.objects.length,
      candidateRelations: input.relations.length,
    });
    const batchId = existing?.id || id('wm_stage');
    const at = nowIso();
    const payloadText = stringify(input);
    try {
      return this.db.transaction(() => {
        this.db.prepare(`
          INSERT INTO intel_world_memory_staging_batches
            (id, idempotency_key, producer_id, payload_hash, status, expected_graph_revision, payload_json, result_json, error_json, created_at, updated_at, committed_at)
          VALUES (?, ?, ?, ?, 'processing', ?, ?, NULL, NULL, ?, ?, NULL)
          ON CONFLICT(idempotency_key) DO UPDATE SET status = 'processing', error_json = NULL, updated_at = excluded.updated_at
        `).run(batchId, idempotencyKey, policy.producerId, payloadHash, input.expectedGraphRevision ?? null, payloadText, at, at);
        const objectResults: WorldMemoryPromotionBatchResult['objects'] = [];
        const relationResults: WorldMemoryPromotionBatchResult['relations'] = [];
        const relationCandidates: WorldMemoryRelationCandidate[] = [];
        const objectIds = new Map<string, string>();
        const promotionActor = policy.producerId === 'sports-desk-project' ? 'server-policy:sports-v2' : policy.producerId === 'reader-entity-project' ? 'server-policy:reader-analysis-v2' : policy.producerId === 'research-retention-project' ? 'server-policy:research-retention-v1' : policy.producerId === 'stock-workspace-project' ? 'server-policy:stock-workspace-retention-v1' : policy.producerId === 'canonical-news-auto-promote'
          ? 'server-policy:canonical-news-auto-project-v1'
          : 'workspace-operator';
        for (const candidate of input.objects.slice(0, policy.maxCandidateObjectsPerRequest)) {
          // Only the review is needed; the full read counts every source of a record that many articles name.
          const current = candidate.object.id ? this.db.prepare('SELECT review_status AS reviewStatus FROM intel_world_memory_objects WHERE id = ?').get(candidate.object.id) as { reviewStatus: string } | undefined : undefined;
          const promotionMetadata = {
            ...(candidate.object.metadata || {}),
            promotionBatchId: batchId,
            reviewSource: policy.producerId,
            ...(input.originSourceId && !candidate.object.metadata?.objectId
              ? { objectId: candidate.localReference || candidate.clientRef }
              : {}),
          };
          const object = this.upsertWorldMemoryObject({
            ...candidate.object,
            reviewStatus: current?.reviewStatus === 'verified' ? 'verified' : 'unreviewed',
            metadata: promotionMetadata,
          }, input.originSourceId ? {
            sourceId: input.originSourceId,
            localReference: candidate.localReference || candidate.clientRef,
            role: policy.producerId==='canonical-news-actor-project'?'actor_mentioned_by':'promoted_from',
            extractionMethod: policy.producerId,
            provenance: { promotionBatchId: batchId, producerId: policy.producerId, ...sportsProvenance, ...(policy.producerId==='canonical-news-actor-project'?{identityAnchorBasis:candidate.object.metadata?.identityAuthority}:{} ) },
          } : undefined);
          if (sports) {
            this.refreshSportsLinks(repairSportsRecord(this.db,object.id,{section:sports,sourceId:input.originSourceId!}));
            Object.assign(object,this.getWorldMemoryObjectIdentity(object.id));
          }
          objectIds.set(candidate.clientRef, object.id);
          objectIds.set(object.id, object.id);
          objectResults.push({ clientRef: candidate.clientRef, object });
          this.db.prepare(`
            INSERT OR IGNORE INTO intel_world_memory_promotion_decisions
              (id, batch_id, candidate_type, candidate_ref, decision, canonical_target_id, actor, reason, evidence_json, created_at)
            VALUES (?, ?, 'object', ?, 'promote_unreviewed', ?, ?, '', '[]', ?)
          `).run(id('wm_decision'), batchId, candidate.clientRef, object.id, promotionActor, nowIso());
        }
        for (const candidate of input.relations.slice(0, policy.maxCandidateRelationsPerRequest)) {
          const sourceObjectId = objectIds.get(candidate.sourceRef) || candidate.sourceRef;
          const targetObjectId = objectIds.get(candidate.targetRef) || candidate.targetRef;
          // Only the endpoints' kinds are needed; the full read counts every source of each (a topic has thousands).
          const endpoint = (objectId: string) => this.db.prepare('SELECT id, kind FROM intel_world_memory_objects WHERE id = ?').get(objectId) as { id: string; kind: WorldMemoryObject['kind'] } | undefined;
          const source = endpoint(sourceObjectId);
          const target = endpoint(targetObjectId);
          const requestedType = normalizeWorldMemoryRelationType(candidate.relation.relationType);
          const definition = getWorldMemoryRelationDefinition(requestedType);
          const endpointValidation = source && target && definition
            ? validateWorldMemoryRelationEndpoints(requestedType, source.kind, target.kind)
            : { valid: false, reason: !source || !target ? 'missing_endpoint' : 'unknown_relation_type' };
          const evidence = Array.isArray(candidate.relation.evidence) ? candidate.relation.evidence : [];
          const hasEvidence = evidence.some((entry) => String((entry as any)?.text || (entry as any)?.quote || '').trim());
          const operatorReviewed = candidate.relation.metadata?.operatorReviewed === true;
          const automaticPolicyApproved = policy.producerId === 'canonical-news-auto-promote'
            && candidate.relation.metadata?.automaticPolicyId === 'canonical-news-auto-project-v1';
          const validationReason = !definition
            ? 'unknown_relation_type'
            : !endpointValidation.valid
              ? endpointValidation.reason || 'invalid_endpoint_kinds'
              : definition.evidenceRequired && !hasEvidence && !operatorReviewed && !automaticPolicyApproved
                ? 'evidence_required'
                : '';
          if (validationReason) {
            const candidateId = id('wm_rel_candidate');
            this.db.prepare(`
              INSERT INTO intel_world_memory_relation_candidates
                (id, batch_id, client_ref, origin_source_id, source_object_id, target_object_id, requested_relation_type, source_kind, target_kind, validation_reason, confidence, evidence_json, payload_json, status, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'review', ?, ?)
            `).run(candidateId, batchId, candidate.clientRef, input.originSourceId || null, sourceObjectId, targetObjectId, requestedType || candidate.relation.relationType, source?.kind || null, target?.kind || null, validationReason, Number(candidate.relation.confidence ?? 0.5), stringify(evidence), stringify(candidate.relation), nowIso(), nowIso());
            const staged: WorldMemoryRelationCandidate = { id: candidateId, clientRef: candidate.clientRef, sourceObjectId, targetObjectId, requestedRelationType: requestedType || candidate.relation.relationType, validationReason, status: 'review' };
            relationCandidates.push(staged);
            this.db.prepare(`
              INSERT OR IGNORE INTO intel_world_memory_promotion_decisions
                (id, batch_id, candidate_type, candidate_ref, decision, canonical_target_id, actor, reason, evidence_json, created_at)
              VALUES (?, ?, 'relation', ?, 'stage_candidate', ?, 'server-policy', ?, ?, ?)
            `).run(id('wm_decision'), batchId, candidate.clientRef, candidateId, validationReason, stringify(evidence), nowIso());
            continue;
          }
          const relation = this.upsertWorldMemoryRelation({
            ...candidate.relation,
            sourceObjectId,
            targetObjectId,
            relationType: requestedType,
            direction: definition?.direction || candidate.relation.direction || 'directed',
            status: 'draft',
            originSourceId: candidate.relation.originSourceId || input.originSourceId || undefined,
            metadata: {
              ...(candidate.relation.metadata || {}),
              promotionBatchId: batchId,
              validationStatus: 'valid',
              epistemicStatus: definition?.defaultEpistemicStatus || 'provisional',
              factualByDefault: definition?.factualByDefault !== false,
            },
          }, policy.producerId==='stock-workspace-project' && requestedType==='mentions'
            && candidate.relation.metadata?.basis==='explicit_snapshot_membership',policy.producerId==='sports-desk-project');
          relationResults.push({ clientRef: candidate.clientRef, relation });
        }
        const committedAt = nowIso();
        const result: WorldMemoryPromotionBatchResult = {
          replayed: false,
          batchId,
          graphRevision: this.getWorldMemoryGraphRevision(),
          objects: objectResults,
          relations: relationResults,
          relationCandidates,
        };
        // The completed receipt is stored in the GZ1 codec (stagingBatchPayloads.ts); hashes stay on the plain text.
        const stored = completedStagingColumns(payloadText, stringify(result), stagingDictionaries(this.db));
        this.db.prepare(`
          UPDATE intel_world_memory_staging_batches
          SET status = 'completed', payload_json = ?, payload_z = ?, result_json = ?, result_z = ?, updated_at = ?, committed_at = ?
          WHERE id = ?
        `).run(stored.payloadJson, stored.payloadZ, stored.resultJson, stored.resultZ, committedAt, committedAt, batchId);
        this.db.prepare(`
          INSERT INTO intel_world_memory_mutation_audit
            (id, request_id, producer_id, action, target_type, target_id, before_revision, after_revision, payload_hash, created_at)
          VALUES (?, ?, ?, 'promotion_batch', 'batch', ?, ?, ?, ?, ?)
        `).run(id('wm_audit'), batchId, policy.producerId, batchId, input.expectedGraphRevision ?? null, result.graphRevision, payloadHash, committedAt);
        return result;
      })();
    } catch (error) {
      const failedAt = nowIso();
      this.db.prepare(`
        INSERT INTO intel_world_memory_staging_batches
          (id, idempotency_key, producer_id, payload_hash, status, expected_graph_revision, payload_json, result_json, error_json, created_at, updated_at, committed_at)
        VALUES (?, ?, ?, ?, 'failed', ?, ?, NULL, ?, ?, ?, NULL)
        ON CONFLICT(idempotency_key) DO UPDATE SET status = 'failed', error_json = excluded.error_json, updated_at = excluded.updated_at
      `).run(batchId, idempotencyKey, policy.producerId, payloadHash, input.expectedGraphRevision ?? null, payloadText, stringify({ message: error instanceof Error ? error.message : String(error) }), at, failedAt);
      throw error;
    }
  }

  ingestWorldMemoryPacket(
    input: WorldMemoryIngestRequest,
    options: { materializeCanonical?: boolean; delivery?: WorldMemoryDeliveryIdentity; [verifiedIngress]?: true } = {},
  ): WorldMemoryIngestResult {
    const at = input.createdAt || nowIso();
    const sourceId = input.id || id('wm_src');
    // A caller-provided delivery or materialization option is not owner authorization.
    if(!options[verifiedIngress]&&reservedLensFinding(input))
      throw Object.assign(Error('Use Lens to save this finding.'),{statusCode:409});
    if(!options[verifiedIngress]&&(isLegacyDossierSource(input)||this.legacyDossierSourceId(sourceId)))
      throw Object.assign(Error('Use the private Report Studio archive owner.'),{statusCode:403});
    const text = normalizeWorldMemoryText(input.text || '');
    const titleSeed = Array.isArray(input.chunks) && input.chunks.length
      ? input.chunks.map((chunk) => normalizeWorldMemoryText(chunk.text)).join('\n\n')
      : text;
    const readableTitle = deriveReadableWorldMemoryTitle(input, titleSeed);
    const explicitChunks: WorldMemoryInputChunk[] = Array.isArray(input.chunks) && input.chunks.length
      ? input.chunks.map((chunk, index) => ({ ...chunk, title: chunk.title || `${readableTitle} · ${index + 1}` }))
      : worldMemoryChunkText(text).map((chunkText, index) => ({ text: chunkText, title: `${readableTitle} · ${index + 1}` }));
    if (!explicitChunks.length) throw Object.assign(new Error('World memory packet requires text or chunks.'), { statusCode: 400 });
    const tags = Array.from(new Set((input.tags || []).map(String).filter(Boolean))).slice(0, 64);
    const labels = Array.from(new Set((input.labels || []).map(String).filter(Boolean))).slice(0, 64);
    const combinedText = explicitChunks.map((chunk) => chunk.text).join('\n\n');
    // Keep the stored content revision aligned with the ingress identity. The
    // readable title and synthesized chunks are materialization details, not
    // new source content.
    const contentHash = worldMemoryContentHash({ ...input, text, chunks: input.chunks });
    const unchangedSourceRow = this.db.prepare(`
      SELECT * FROM intel_world_memory_sources
      WHERE id = ? AND content_hash = ? AND deleted_at IS NULL
    `).get(sourceId, contentHash) as any;
    if (unchangedSourceRow) {
      const storedDelivery = parseJson<Record<string, unknown>>(unchangedSourceRow.metadata_json, {}).worldMemoryDelivery as Record<string, unknown> | null | undefined;
      const deliveryMatches = !options.delivery || (storedDelivery && typeof storedDelivery === 'object'
        && String(storedDelivery.contentRevision || '') === options.delivery.contentRevision
        && String(storedDelivery.policyRevision || '') === options.delivery.policyRevision
        && String(storedDelivery.producerId || '') === options.delivery.producerId
        && String(storedDelivery.originClass || '') === options.delivery.originClass
        && String(storedDelivery.projectionPolicy || '') === options.delivery.projectionPolicy
        && Number(storedDelivery.generation || 0) === options.delivery.generation
        && (storedDelivery.sourceRevision || null) === (options.delivery.sourceRevision || null)
        && (storedDelivery.sourceRevisionNumber == null ? null : Number(storedDelivery.sourceRevisionNumber)) === (options.delivery.sourceRevisionNumber ?? null));
      if (deliveryMatches) {
        const unchangedResult = this.worldMemoryIngestResultForSource(sourceId);
        if (unchangedResult) return unchangedResult;
      }
    }
    const encryptionProbe = this.encryptWorldMemoryText('');
    // When this source's content last changed. Withdrawal, restore and metadata
    // enrichment move updated_at but not this, so an as-of read can tell a real
    // revision from a lifecycle change. Unknown for older rows (left unset).
    const priorContent = this.db.prepare('SELECT content_hash, metadata_json FROM intel_world_memory_sources WHERE id = ?').get(sourceId) as { content_hash: string; metadata_json: string } | undefined;
    const priorChangedAt = priorContent && priorContent.content_hash === contentHash ? parseJson<Record<string, unknown>>(priorContent.metadata_json, {}).contentChangedAt : undefined;
    // A change is dated by the host clock, never a caller-supplied time, so a backdated
    // re-ingest cannot place new content before a cutoff.
    const contentChangedAt = !priorContent ? at : priorContent.content_hash !== contentHash ? nowIso() : typeof priorChangedAt === 'string' ? priorChangedAt : undefined;
    const sourceMetadata = {
      ...(input.metadata || {}),
      contentChangedAt,
      originalTitle: input.title !== readableTitle ? input.title : undefined,
      policyEnvelope: resolveWorldMemoryPolicyEnvelope(input),
      worldMemoryDelivery: options.delivery ? {
        schemaVersion: options.delivery.schemaVersion,
        contentRevision: options.delivery.contentRevision,
        policyRevision: options.delivery.policyRevision,
        producerId: options.delivery.producerId,
        originClass: options.delivery.originClass,
        projectionPolicy: options.delivery.projectionPolicy,
        sourceRevision: options.delivery.sourceRevision,
        sourceRevisionNumber: options.delivery.sourceRevisionNumber,
        generation: options.delivery.generation,
      } : undefined,
    };
    const source: WorldMemorySource = {
      id: sourceId,
      title: readableTitle,
      sourceApp: input.sourceApp || 'unknown',
      sourceKind: input.sourceKind || 'manual_packet',
      scopeKey: input.scopeKey || 'global',
      projectId: input.projectId || null,
      datasetId: input.datasetId || null,
      sensitivity: input.sensitivity || 'internal',
      encryptionState: encryptionProbe.encryptionState,
      contentHash,
      byteSize: Buffer.byteLength(combinedText, 'utf8'),
      chunkCount: explicitChunks.length,
      nodeCount: 0,
      edgeCount: 0,
      tags,
      labels,
      metadata: sourceMetadata,
      originClass: 'legacy',
      projectionPolicy: 'legacy_compat',
      quarantineStatus: 'clear',
      quarantineReason: null,
      createdAt: at,
      updatedAt: at,
      deletedAt: null,
      deletedReason: null,
    };
    const chunks = explicitChunks.map((chunk, index) => {
      const chunkId = chunk.id || id('wm_chunk');
      const chunkText = normalizeWorldMemoryText(chunk.text);
      const stored = this.encryptWorldMemoryText(chunkText);
      // F-002: no legacy 384-d vector is computed or stored. A vector supplied
      // by the producer has no versioned space to live in; it is disclosed, not
      // silently used or dropped. Meaning search indexes the retained text.
      const incomingEmbedding = Array.isArray(chunk.embedding) && chunk.embedding.length
        ? { incomingEmbedding: { dimensions: chunk.embedding.length, disposition: 'not-retained: no versioned embedding space' } }
        : {};
      return {
        id: chunkId,
        sourceId,
        chunkIndex: index,
        title: chunk.title || null,
        preview: summarizeWorldMemoryText(chunkText),
        text: chunkText,
        contentHash: sha256(chunkText),
        tokenCount: tokenizeWorldMemory(chunkText).length,
        embeddingMethod: 'none' as WorldMemoryEmbeddingMethod,
        embeddingDimensions: 0,
        vectorRowid: null as number | null,
        metadata: { ...(chunk.metadata || {}), ...incomingEmbedding },
        createdAt: at,
        stored,
      };
    });
    const graph = buildWorldMemoryGraph({
      sourceId,
      title: readableTitle,
      sourceApp: source.sourceApp,
      sourceKind: source.sourceKind,
      scopeKey: source.scopeKey,
      projectId: source.projectId,
      text: combinedText,
      tags: [...tags, ...labels],
      labels,
      datasetId: source.datasetId,
      metadata: source.metadata,
      entities: input.entities || [],
      chunkIds: chunks.map((chunk) => chunk.id),
    });
    source.nodeCount = graph.nodes.length;
    source.edgeCount = graph.edges.length;
    this.db.transaction(() => {
      this.deleteWorldVectorsForSource(sourceId);
      this.db.prepare('DELETE FROM intel_world_memory_chunks WHERE source_id = ?').run(sourceId);
      this.db.prepare(`
        INSERT INTO intel_world_memory_sources
        (id, title, source_app, source_kind, scope_key, project_id, dataset_id, sensitivity, encryption_state, content_hash, byte_size, chunk_count, node_count, edge_count, tags_json, labels_json, metadata_json, created_at, updated_at, deleted_at, deleted_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title,
          source_app = excluded.source_app, source_kind = excluded.source_kind, scope_key = excluded.scope_key,
          project_id = excluded.project_id, dataset_id = excluded.dataset_id, sensitivity = excluded.sensitivity, encryption_state = excluded.encryption_state,
          content_hash = excluded.content_hash, byte_size = excluded.byte_size, chunk_count = excluded.chunk_count,
          node_count = excluded.node_count, edge_count = excluded.edge_count, tags_json = excluded.tags_json,
          labels_json = excluded.labels_json, metadata_json = excluded.metadata_json, updated_at = excluded.updated_at,
          deleted_at = NULL, deleted_reason = NULL
      `).run(source.id, source.title, source.sourceApp, source.sourceKind, source.scopeKey, source.projectId, source.datasetId, source.sensitivity, source.encryptionState, source.contentHash, source.byteSize, source.chunkCount, source.nodeCount, source.edgeCount, stringify(source.tags), stringify(source.labels), stringify(source.metadata), source.createdAt, source.updatedAt);
      const chunkInsert = this.db.prepare(`
        INSERT INTO intel_world_memory_chunks
        (id, source_id, chunk_index, title, content_hash, token_count, preview, content_text, content_ciphertext, content_iv, content_tag, embedding_method, embedding_dimensions, embedding_json, vector_rowid, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const chunk of chunks) {
        chunkInsert.run(chunk.id, sourceId, chunk.chunkIndex, chunk.title, chunk.contentHash, chunk.tokenCount, chunk.stored.contentCiphertext ? '' : chunk.preview, chunk.stored.contentText, chunk.stored.contentCiphertext, chunk.stored.contentIv, chunk.stored.contentTag, chunk.embeddingMethod, chunk.embeddingDimensions, '[]', null, stringify(chunk.metadata), chunk.createdAt);
      }
      // The source's derived graph is kept as one compressed value (storage/sourceGraphs.ts), with the same rows the
      // old per-row upserts produced; it also removes any legacy rows of this source.
      writeSourceGraph(this.db, sourceId, sourceGraphRowsFromBuild(sourceId, graph, at), at);
      this.persistWorldMemoryExtractionLayer(source, input, combinedText);
      if (options.materializeCanonical !== false) {
        this.materializeCanonicalWorldMemoryGraph(source, graph);
      }
    })();
    return {
      source,
      chunks: chunks.map(({ text: _text, stored: _stored, ...chunk }) => chunk),
      nodes: graph.nodes,
      edges: graph.edges,
      vectorIndexed: this.worldMemoryVectorStatus.sqliteVecAvailable && chunks.some((chunk) => chunk.vectorRowid != null),
    };
  }

  private getCanonicalWorldMemoryGraph(input: {
    query?: string;
    sourceIds?: string[];
    projectId?: string | null;
    sourceApp?: string | null;
    limit?: number;
    offset?: number;
    policyProfile?: WorldMemoryReadPolicyProfile;
  }): import('../../../types/worldMemory').WorldMemoryGraphResult {
    const policy = resolveWorldMemoryReadPolicy(input.policyProfile || 'legacy-compatible');
    const policyFingerprint = worldMemoryReadPolicyFingerprint(policy);
    const limit = Math.max(1, Math.min(Number(input.limit || 250), 2_000));
    const offset = Math.max(0, Number(input.offset || 0));
    const clauses = ['o.deleted_at IS NULL', worldMemoryObjectSourceLivenessSql('o')];
    const params: unknown[] = [];
    appendWorldMemoryObjectReadPolicy(clauses, params, 'o', policy);
    const likeStatus = pushWorldMemoryLikeQuery(clauses, params, input.query, [
      'o.normalized_label',
      'lower(o.description)',
      'lower(o.aliases_json)',
    ]);
    if (likeStatus === 'empty') {
      return {
        nodes: [],
        edges: [],
        offset,
        nextOffset: undefined,
        totalEligible: 0,
        hasMore: false,
        truncated: false,
        diagnostics: {
          integrity: 'empty',
          countsExact: true,
          includeInfrastructure: false,
          sourceCount: 0,
          totalCandidateNodes: 0,
          totalEligibleNodes: 0,
          returnedNodes: 0,
          totalCandidateEdges: 0,
          returnedEdges: 0,
          orphanNodeCount: 0,
          rejectedInvalidLabelCount: 0,
          kindCounts: {},
          policyProfile: policy.profile,
          policyFingerprint,
        },
      };
    }
    if (input.projectId) { clauses.push('(o.project_id = ? OR o.project_id IS NULL)'); params.push(input.projectId); }
    if (input.sourceIds?.length) {
      clauses.push(`EXISTS (SELECT 1 FROM intel_world_memory_object_sources os WHERE os.object_id = o.id AND os.source_id IN (${input.sourceIds.map(() => '?').join(',')}))`);
      params.push(...input.sourceIds);
    }
    if (input.sourceApp) {
      clauses.push('EXISTS (SELECT 1 FROM intel_world_memory_object_sources os JOIN intel_world_memory_sources s ON s.id = os.source_id WHERE os.object_id = o.id AND s.source_app = ? AND s.deleted_at IS NULL)');
      params.push(input.sourceApp);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const totalEligible = Number((this.db.prepare(`SELECT COUNT(*) AS value FROM intel_world_memory_objects o ${where}`).get(...params) as any)?.value || 0);
    const seedRows = this.db.prepare(`
      SELECT o.*, ${liveObjectSourceCountSql('o')} AS source_count
      FROM intel_world_memory_objects o ${where}
      ORDER BY
        CASE o.kind
          WHEN 'entity' THEN 0 WHEN 'event' THEN 0 WHEN 'location' THEN 0 WHEN 'identifier' THEN 0
          WHEN 'claim' THEN 0 WHEN 'evidence' THEN 0 WHEN 'hypothesis' THEN 0 WHEN 'contradiction' THEN 0
          WHEN 'agent' THEN 0 WHEN 'task' THEN 0 WHEN 'investigation_run' THEN 0 ELSE 1
        END,
        o.confidence DESC, o.updated_at DESC, o.display_label COLLATE NOCASE
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as any[];
    const seedIds = seedRows.map((row) => String(row.id));

    let contextualIds: string[] = [];
    if (input.query?.trim() && seedIds.length && seedIds.length < limit) {
      const contextClauses = [
        `seed.object_id IN (${seedIds.map(() => '?').join(',')})`,
        'peer_object.deleted_at IS NULL',
      ];
      const contextParams: unknown[] = [...seedIds];
      appendWorldMemoryObjectReadPolicy(contextClauses, contextParams, 'peer_object', policy);
      contextualIds = (this.db.prepare(`
        SELECT DISTINCT peer.object_id AS id
        FROM intel_world_memory_object_sources seed
        JOIN intel_world_memory_sources live_source ON live_source.id = seed.source_id AND live_source.deleted_at IS NULL
        JOIN intel_world_memory_object_sources peer ON peer.source_id = seed.source_id
        JOIN intel_world_memory_objects peer_object ON peer_object.id = peer.object_id
        WHERE ${contextClauses.join(' AND ')}
        ORDER BY peer_object.confidence DESC, peer_object.updated_at DESC
        LIMIT ?
      `).all(...contextParams, limit - seedIds.length) as any[]).map((row) => String(row.id));
    }
    const anchorIds = Array.from(new Set([...seedIds, ...contextualIds])).slice(0, limit);

    let relationRows: any[] = [];
    if (anchorIds.length) {
      const relationClauses = [
        // "+": start from the two ends of a link, not from every live link (see loadPolicyObjects below).
        '+r.deleted_at IS NULL',
        '+source_object.deleted_at IS NULL',
        '+target_object.deleted_at IS NULL',
        `(r.source_object_id IN (${anchorIds.map(() => '?').join(',')}) OR r.target_object_id IN (${anchorIds.map(() => '?').join(',')}))`,
      ];
      const relationParams: unknown[] = [...anchorIds, ...anchorIds];
      appendWorldMemoryRelationReadPolicy(relationClauses, relationParams, 'r', policy);
      appendWorldMemoryObjectReadPolicy(relationClauses, relationParams, 'source_object', policy);
      appendWorldMemoryObjectReadPolicy(relationClauses, relationParams, 'target_object', policy);
      relationRows = this.db.prepare(`
        SELECT r.*
        FROM intel_world_memory_relations r
        JOIN intel_world_memory_objects source_object ON source_object.id = r.source_object_id
        JOIN intel_world_memory_objects target_object ON target_object.id = r.target_object_id
        WHERE ${relationClauses.join(' AND ')}
        ORDER BY r.confidence DESC, r.updated_at DESC LIMIT ?
      `).all(...relationParams, Math.max(limit * 4, 500)) as any[];
    }
    const neighborIds = Array.from(new Set(relationRows.flatMap((row) => [String(row.source_object_id), String(row.target_object_id)])))
      .filter((objectId) => !anchorIds.includes(objectId))
      .slice(0, Math.max(0, limit - anchorIds.length));
    const contextOnlyIds = anchorIds.filter((objectId) => !seedIds.includes(objectId));
    const loadPolicyObjects = (ids: string[]) => {
      if (!ids.length) return [] as any[];
      // Unary plus: seek by ID. Without it SQLite walked every live record through the deleted_at index
      // (100 IDs: 2.8 s cold vs 2 ms on the operator store, 21 Nov).
      const loadClauses = [`o.id IN (${ids.map(() => '?').join(',')})`, '+o.deleted_at IS NULL'];
      const loadParams: unknown[] = [...ids];
      appendWorldMemoryObjectReadPolicy(loadClauses, loadParams, 'o', policy);
      return this.db.prepare(`
        SELECT o.*, ${liveObjectSourceCountSql('o')} AS source_count
        FROM intel_world_memory_objects o WHERE ${loadClauses.join(' AND ')}
      `).all(...loadParams) as any[];
    };
    const contextRows = loadPolicyObjects(contextOnlyIds);
    const neighborRows = loadPolicyObjects(neighborIds);
    const objectRows = [...seedRows, ...contextRows, ...neighborRows];
    const selectedIds = new Set(objectRows.map((row) => String(row.id)));
    // Graph pages are a bounded visualization projection, not an object export.
    // Ingestion metadata can contain the complete extraction packet (including
    // every sibling object and link) on *each* canonical object. Returning that
    // packet for 100 nodes inflated a normal graph page to several megabytes and
    // made the browser look stuck while it parsed duplicate data. Keep the
    // provenance and display fields used by the map; full records remain
    // available through the object/detail APIs.
    const graphMetadata = (metadata: Record<string, unknown>) => {
      const allowedKeys = [
        'eventId', 'canonicalEventKey', 'coverageClusterId', 'storyClusterId', 'eventKey', 'publishedAt', 'url', 'sourceUrl', 'source', 'provider',
        'originalSourceApp', 'sourceApp', 'sourceKind', 'sourceTitle',
        'capturedAt', 'bridge', 'extractionStage', 'enrichmentStatus',
        'identityScope', 'sourceField', 'spanStart', 'spanEnd', 'verified',
        'supports', 'extractionMethod', 'provenanceSourceId',
      ];
      return Object.fromEntries(allowedKeys
        .filter((key) => !['eventId','canonicalEventKey','coverageClusterId','storyClusterId','eventKey'].includes(key) || typeof metadata[key]==='string' && (metadata[key] as string).trim().length>0 && (metadata[key] as string).length<=512)
        .filter((key) => metadata[key] !== undefined)
        .map((key) => [key, metadata[key]]));
    };
    const nodes: WorldMemoryNode[] = objectRows.map((row) => {
      const object = this.worldObjectFromRow(row);
      return {
        id: object.id,
        sourceId: String(object.metadata.provenanceSourceId || 'canonical-unified-memory'),
        nodeKey: `object:${object.id}`,
        label: object.displayLabel,
        kind: object.kind,
        weight: object.confidence,
        metadata: {
          ...graphMetadata(object.metadata),
          sensitivity:object.sensitivity,
          imageUrl:object.metadata.imageUrl || object.metadata.image,
          publisher:object.metadata.publisher,
          canonicalObjectId: object.id,
          canonicalKey: object.canonicalKey,
          objectType: object.subtype,
          summary: object.description,
          aliases: object.aliases,
          identifiers: object.identifiers,
          sourceCount: object.sourceCount,
          recordType: object.kind,
          graphRevision: object.revision,
          reviewStatus: object.reviewStatus,
          epistemicClass: object.epistemicClass,
          quarantineStatus: object.quarantineStatus,
          policyProfile: policy.profile,
          policyFingerprint,
        },
      };
    });
    const edges: WorldMemoryEdge[] = relationRows
      .filter((row) => selectedIds.has(String(row.source_object_id)) && selectedIds.has(String(row.target_object_id)))
      .map((row) => {
        const relation = this.worldRelationFromRow(row);
        return {
          id: relation.id,
          sourceId: relation.originSourceId || 'canonical-unified-memory',
          sourceNodeKey: `object:${relation.sourceObjectId}`,
          targetNodeKey: `object:${relation.targetObjectId}`,
          relation: relation.relationType as WorldMemoryEdge['relation'],
          weight: relation.confidence,
          metadata: {
            ...relation.metadata,
            ...relationSupportMetadata(relation),
            canonicalRelationId: relation.id,
            direction: relation.direction,
            label: relation.label,
            description: relation.description,
            evidence: relation.evidence,
            status: relation.status,
            epistemicStatus: relation.epistemicStatus,
            validationStatus: relation.validationStatus,
            quarantineStatus: relation.quarantineStatus,
            policyProfile: policy.profile,
            policyFingerprint,
          },
        };
      });
    const connected = new Set(edges.flatMap((edge) => [edge.sourceNodeKey, edge.targetNodeKey]));
    const orphanNodeCount = nodes.filter((node) => !connected.has(node.nodeKey)).length;
    const kindCounts = Object.fromEntries((this.db.prepare(`SELECT o.kind, COUNT(*) AS value FROM intel_world_memory_objects o ${where} GROUP BY o.kind`).all(...params) as any[])
      .map((row) => [String(row.kind), Number(row.value || 0)]));
    const sourceCount = Number((this.db.prepare(`
      SELECT COUNT(DISTINCT os.source_id) AS value
      FROM intel_world_memory_object_sources os
      JOIN intel_world_memory_sources source ON source.id = os.source_id AND source.deleted_at IS NULL
      JOIN intel_world_memory_objects o ON o.id = os.object_id
      ${where}
    `).get(...params) as any)?.value || 0);
    const allRelationClauses = ['r.deleted_at IS NULL', 'source_object.deleted_at IS NULL', 'target_object.deleted_at IS NULL'];
    const allRelationParams: unknown[] = [];
    appendWorldMemoryRelationReadPolicy(allRelationClauses, allRelationParams, 'r', policy);
    appendWorldMemoryObjectReadPolicy(allRelationClauses, allRelationParams, 'source_object', policy);
    appendWorldMemoryObjectReadPolicy(allRelationClauses, allRelationParams, 'target_object', policy);
    const totalCandidateEdges = Number((this.db.prepare(`
      SELECT COUNT(*) AS value
      FROM intel_world_memory_relations r
      JOIN intel_world_memory_objects source_object ON source_object.id = r.source_object_id
      JOIN intel_world_memory_objects target_object ON target_object.id = r.target_object_id
      WHERE ${allRelationClauses.join(' AND ')}
    `).get(...allRelationParams) as any)?.value || 0);
    const hasMore = offset + seedRows.length < totalEligible;
    return {
      nodes,
      edges,
      offset,
      nextOffset: hasMore ? offset + seedRows.length : undefined,
      totalEligible,
      hasMore,
      truncated: hasMore,
      diagnostics: {
        integrity: nodes.length === 0 ? 'empty' : edges.length === 0 || orphanNodeCount / Math.max(1, nodes.length) > 0.8 ? 'sparse' : 'healthy',
        countsExact: true,
        includeInfrastructure: false,
        sourceCount,
        totalCandidateNodes: totalEligible,
        totalEligibleNodes: totalEligible,
        returnedNodes: nodes.length,
        totalCandidateEdges,
        returnedEdges: edges.length,
        orphanNodeCount,
        rejectedInvalidLabelCount: 0,
        kindCounts,
        policyProfile: policy.profile,
        policyFingerprint,
      },
    };
  }

  getWorldMemoryGraph(input: {
    query?: string;
    sourceIds?: string[];
    projectId?: string | null;
    sourceApp?: string | null;
    limit?: number;
    offset?: number;
    includeInfrastructure?: boolean;
    policyProfile?: WorldMemoryReadPolicyProfile;
  } = {}): import('../../../types/worldMemory').WorldMemoryGraphResult {
    const policy = resolveWorldMemoryReadPolicy(input.policyProfile || 'legacy-compatible');
    const policyFingerprint = worldMemoryReadPolicyFingerprint(policy);
    const canonicalExists = Boolean(this.db.prepare(`SELECT 1 AS value FROM intel_world_memory_objects o WHERE o.deleted_at IS NULL AND ${worldMemoryObjectSourceLivenessSql('o')} LIMIT 1`).get());
    if (canonicalExists && input.includeInfrastructure !== true) return this.getCanonicalWorldMemoryGraph({ ...input, policyProfile: policy.profile });
    const limit = Math.max(1, Math.min(Number(input.limit || 250), 2_000));
    const offset = Math.max(0, Math.min(Number(input.offset || 0), 100_000));
    const includeInfrastructure = input.includeInfrastructure === true;
    const emptyGraph = (sourceCount = 0): import('../../../types/worldMemory').WorldMemoryGraphResult => ({
      nodes: [], edges: [], offset, totalEligible: 0, hasMore: false, truncated: false,
      diagnostics: {
        integrity: 'empty', countsExact: true, includeInfrastructure, sourceCount,
        totalCandidateNodes: 0, totalEligibleNodes: 0, returnedNodes: 0,
        totalCandidateEdges: 0, returnedEdges: 0, orphanNodeCount: 0,
        rejectedInvalidLabelCount: 0, kindCounts: {}, policyProfile: policy.profile, policyFingerprint,
      },
    });
    let sourceIds = Array.from(new Set(input.sourceIds || [])).filter(Boolean);
    const hadExplicitSourceFilter = sourceIds.length > 0 || Boolean(input.projectId) || Boolean(input.sourceApp);
    const query = normalizeWorldMemoryText(input.query || '').trim();
    if (!sourceIds.length && query) {
      const requestedLimit = Math.max(30, Math.min(Number(input.limit || 250), 2_000));
      const like = `%${query.toLowerCase()}%`;
      // F-002: passage matches come from retained chunk titles and text, not the
      // retired 384-d token-hash lane. F-085: the whole chunk is matched in process
      // (it used to be only a plaintext 240-character preview); policy is applied first.
      const passageClauses = ['s.deleted_at IS NULL'];
      const passageParams: unknown[] = [];
      appendWorldMemorySourceReadPolicy(passageClauses, passageParams, 's', policy);
      passageClauses.push(`(lower(c.title) LIKE ? OR lower(${worldMemoryChunkTextSql('c')}) LIKE ?)`);
      passageParams.push(like, like);
      const passageIds = (this.db.prepare(`
        SELECT DISTINCT c.source_id AS id FROM intel_world_memory_chunks c
        JOIN intel_world_memory_sources s ON s.id = c.source_id
        WHERE ${passageClauses.join(' AND ')}
        ORDER BY s.updated_at DESC LIMIT ?
      `).all(...passageParams, Math.min(120, Math.max(24, Math.ceil(requestedLimit / 10)))) as any[]).map((row) => String(row.id));
      // Node labels: per-source graphs are stored one compressed value per source (storage/sourceGraphs.ts), so a
      // label match uses the canonical records materialised from them, plus rows of sources not converted yet.
      const nodeRows = [
        ...this.db.prepare(`
          SELECT DISTINCT os.source_id AS id FROM intel_world_memory_objects o
          JOIN intel_world_memory_object_sources os ON os.object_id = o.id
          WHERE o.deleted_at IS NULL AND lower(o.display_label) LIKE ? LIMIT ?
        `).all(like, Math.min(500, requestedLimit)) as any[],
        ...this.db.prepare(`
          SELECT DISTINCT source_id AS id FROM intel_world_memory_nodes
          WHERE lower(label) LIKE ? ORDER BY weight DESC LIMIT ?
        `).all(like, Math.min(500, requestedLimit)) as any[],
      ];
      const sourceClauses = ['s.deleted_at IS NULL', '(lower(s.title) LIKE ? OR lower(s.tags_json) LIKE ? OR lower(s.labels_json) LIKE ? OR lower(s.metadata_json) LIKE ?)'];
      const sourceParams: unknown[] = [like, like, like, like];
      appendWorldMemorySourceReadPolicy(sourceClauses, sourceParams, 's', policy);
      const sourceRows = this.db.prepare(`
        SELECT s.id FROM intel_world_memory_sources s
        WHERE ${sourceClauses.join(' AND ')}
        ORDER BY s.updated_at DESC LIMIT ?
      `).all(...sourceParams, Math.min(500, requestedLimit)) as any[];
      sourceIds = Array.from(new Set([
        ...passageIds,
        ...nodeRows.map((row) => String(row.id)),
        ...sourceRows.map((row) => String(row.id)),
      ].filter(Boolean))).slice(0, Math.min(800, Math.max(80, requestedLimit)));
    }
    if (sourceIds.length || input.projectId || input.sourceApp) {
      const sourceClauses: string[] = ['s.deleted_at IS NULL'];
      const sourceParams: unknown[] = [];
      appendWorldMemorySourceReadPolicy(sourceClauses, sourceParams, 's', policy);
      if (sourceIds.length) { sourceClauses.push(`s.id IN (${sourceIds.map(() => '?').join(',')})`); sourceParams.push(...sourceIds); }
      if (input.projectId) { sourceClauses.push('(s.project_id = ? OR s.project_id IS NULL)'); sourceParams.push(input.projectId); }
      else sourceClauses.push('s.project_id IS NULL');
      if (input.sourceApp) { sourceClauses.push('s.source_app = ?'); sourceParams.push(input.sourceApp); }
      const rows = this.db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE ${sourceClauses.join(' AND ')} ORDER BY s.updated_at DESC LIMIT ?`)
        .all(...sourceParams, limit) as any[];
      sourceIds = rows.map((row) => String(row.id));
      if (!sourceIds.length && hadExplicitSourceFilter) return emptyGraph();
    }
    if (!sourceIds.length) {
      const fallbackClauses = ['s.deleted_at IS NULL'];
      const fallbackParams: unknown[] = [];
      appendWorldMemorySourceReadPolicy(fallbackClauses, fallbackParams, 's', policy);
      if (input.projectId) { fallbackClauses.push('(s.project_id = ? OR s.project_id IS NULL)'); fallbackParams.push(input.projectId); }
      else fallbackClauses.push('s.project_id IS NULL');
      const rows = this.db.prepare(`SELECT s.id FROM intel_world_memory_sources s WHERE ${fallbackClauses.join(' AND ')} ORDER BY s.updated_at DESC LIMIT ?`)
        .all(...fallbackParams, limit) as any[];
      sourceIds = rows.map((row) => String(row.id));
      if (!sourceIds.length) return emptyGraph();
    }
    const analyticalKinds = new Set([
      'entity', 'event', 'location', 'identifier', 'domain', 'strategy', 'claim_type', 'framework',
      'claim', 'evidence', 'hypothesis', 'contradiction', 'agent', 'task', 'investigation_run',
    ]);
    // The chosen sources' graph rows (at most `limit` sources, 2,000), decoded once; the counts, order and limits are
    // the former SQL ones: nodes by weight then label, edges by weight then relation.
    const graphs = readSourceGraphs(this.db, sourceIds);
    const allNodes: SourceGraphNodeRow[] = [], allEdges: SourceGraphEdgeRow[] = [];
    for (const graph of graphs.values()) { allNodes.push(...graph.nodes); allEdges.push(...graph.edges); }
    const candidateNodes = includeInfrastructure ? allNodes : allNodes.filter((row) => analyticalKinds.has(row.kind));
    const totalCandidateNodes = allNodes.length;
    const totalProjectableCandidates = candidateNodes.length;
    const totalCandidateEdges = allEdges.length;
    const fetchLimit = Math.min(50_000, Math.max((offset + limit) * 4, offset + limit + 1_000));
    const nodeRows = [...candidateNodes].sort((a, b) => b.weight - a.weight || byText(a.label, b.label)).slice(0, fetchLimit);
    const eligibleNodes = nodeRows.map((row) => this.worldNodeFromRow(row)).filter((node) => isRenderableWorldMemoryNode(node, { includeInfrastructure }));
    const rejectedInvalidLabelCount = Math.max(0, nodeRows.length - eligibleNodes.length);
    const countsExact = nodeRows.length >= totalProjectableCandidates;
    const totalEligible = Math.max(offset + Math.min(limit, Math.max(0, eligibleNodes.length - offset)), totalProjectableCandidates - (countsExact ? rejectedInvalidLabelCount : 0));
    const nodes = eligibleNodes.slice(offset, offset + limit).map((node) => this.worldNodeForGraphProjection(node));
    const nodeKeys = new Set(nodes.map((node) => node.nodeKey));
    const edgeRows = [...allEdges].sort((a, b) => b.weight - a.weight || byText(a.relation, b.relation)).slice(0, fetchLimit * 2);
    const edges = edgeRows.map((row) => this.worldEdgeFromRow(row)).filter((edge) => nodeKeys.has(edge.sourceNodeKey) && nodeKeys.has(edge.targetNodeKey)).slice(0, limit * 2);
    const connectedNodeKeys = new Set(edges.flatMap((edge) => [edge.sourceNodeKey, edge.targetNodeKey]));
    const orphanNodeCount = nodes.filter((node) => !connectedNodeKeys.has(node.nodeKey)).length;
    const kindCounts: Record<string, number> = {};
    for (const row of candidateNodes) kindCounts[String(row.kind)] = (kindCounts[String(row.kind)] || 0) + 1;
    const hasMore = offset + nodes.length < totalEligible;
    const integrity = nodes.length === 0 ? 'empty' : rejectedInvalidLabelCount > 0 ? 'degraded' : edges.length === 0 || orphanNodeCount / Math.max(1, nodes.length) > 0.8 ? 'sparse' : 'healthy';
    return {
      nodes, edges, offset, nextOffset: hasMore ? offset + nodes.length : undefined,
      totalEligible, hasMore, truncated: hasMore,
      diagnostics: {
        integrity, countsExact, includeInfrastructure, sourceCount: sourceIds.length,
        totalCandidateNodes, totalEligibleNodes: totalEligible, returnedNodes: nodes.length,
        totalCandidateEdges, returnedEdges: edges.length, orphanNodeCount,
        rejectedInvalidLabelCount, kindCounts, policyProfile: policy.profile, policyFingerprint,
      },
    };
  }

  private canonicalNewsArticleFromRow(row: any): CanonicalNewsArticle {
    return {
      id: String(row.id),
      identityKey: String(row.identity_key),
      normalizedUrl: row.normalized_url || null,
      publisher: String(row.publisher || 'unknown-publisher'),
      currentRevisionId: String(row.current_revision_id || ''),
      firstObservedAt: String(row.first_observed_at),
      lastObservedAt: String(row.last_observed_at),
      observationCount: Number(row.observation_count || 0),
      revisionCount: Number(row.revision_count || 0),
      metadata: parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private canonicalNewsRevisionFromRow(row: any): CanonicalNewsArticleRevision {
    return {
      id: String(row.id),
      articleId: String(row.article_id),
      revisionNumber: Number(row.revision_number || 1),
      title: String(row.title),
      summary: String(row.summary || ''),
      content: String(row.content || ''),
      publisher: String(row.publisher || 'unknown-publisher'),
      publishedAt: row.published_at || null,
      imageUrl: row.image_url || null,
      language: String(row.language || 'en'),
      contentHash: String(row.content_hash),
      metadata: parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {}),
      createdAt: String(row.created_at),
    };
  }

  private canonicalNewsStoryFromRow(row: any): CanonicalNewsStory {
    return {
      id: String(row.id),
      storyKey: String(row.story_key),
      label: String(row.label),
      topic: row.topic || null,
      firstObservedAt: String(row.first_observed_at),
      lastObservedAt: String(row.last_observed_at),
      articleCount: Number(row.article_count || 0),
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private canonicalNewsObservationFromRow(row: any): CanonicalNewsObservation {
    return {
      id: String(row.id),
      provider: String(row.provider),
      producerId: String(row.producer_id),
      externalId: row.external_id || null,
      rawUrl: row.raw_url || null,
      normalizedUrl: row.normalized_url || null,
      title: String(row.title),
      publisher: String(row.publisher),
      publishedAt: row.published_at || null,
      observedAt: String(row.observed_at),
      observationFingerprint: String(row.observation_fingerprint),
      articleId: String(row.article_id),
      revisionId: String(row.revision_id),
      storyId: String(row.story_id),
      metadata: parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {}),
      createdAt: String(row.created_at),
    };
  }

  private canonicalNewsProjectionFromRow(row: any): CanonicalNewsProjectionReceipt {
    return {
      id: String(row.id),
      revisionId: String(row.revision_id),
      projectionPolicy: String(row.projection_policy),
      status: row.status,
      worldMemorySourceId: row.world_memory_source_id || null,
      error: row.error || null,
      reviewStatus: row.review_status === 'approved' || row.review_status === 'rejected' ? row.review_status : 'pending',
      reviewedBy: row.reviewed_by || null,
      operatorLabel: row.operator_label || null,
      reviewReason: row.review_reason || null,
      reviewedAt: row.reviewed_at || null,
      attemptCount: Number(row.attempt_count || 0),
      lastAttemptAt: row.last_attempt_at || null,
      ingressReceiptId: row.ingress_receipt_id || null,
      promotionBatchId: row.promotion_batch_id || null,
      promotedAt: row.promoted_at || null,
      promotedBy: row.promoted_by || null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  ingestCanonicalNewsObservation(input: CanonicalNewsObservationInput): CanonicalNewsIngestResult {
    const incomingImageUrl = input.imageUrl && !isAppStockNewsImageUrl(input.imageUrl) ? input.imageUrl : null;
    const provider = normalizeCanonicalNewsText(input.provider).toLowerCase().slice(0, 120);
    const producerId = normalizeCanonicalNewsText(input.producerId).toLowerCase().slice(0, 160);
    const title = normalizeCanonicalNewsText(input.title).slice(0, 500);
    if (!provider || !producerId || !title) {
      throw Object.assign(new Error('provider, producerId, and title are required.'), { statusCode: 400 });
    }
    const publisher = normalizeCanonicalNewsPublisher(input.publisher);
    const topic = normalizeCanonicalNewsFeedTopic(input.topic);
    const normalizedUrl = normalizeCanonicalNewsUrl(input.url);
    const observedAt = input.observedAt && Number.isFinite(Date.parse(input.observedAt))
      ? new Date(input.observedAt).toISOString()
      : nowIso();
    const publishedAt = input.publishedAt && Number.isFinite(Date.parse(input.publishedAt))
      ? new Date(input.publishedAt).toISOString()
      : null;
    const summary = normalizeCanonicalNewsText(input.summary).slice(0, 20_000);
    const content = normalizeCanonicalNewsText(input.content).slice(0, 500_000);
    const language = normalizeCanonicalNewsText(input.language || 'en').toLowerCase().slice(0, 16) || 'en';
    const sourceRevisionKey = normalizeCanonicalNewsText(input.sourceRevisionKey).slice(0, 240) || null;
    const metadata = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};
    const incomingArticleTopics = isCurrentArticleTopicResult(metadata.articleTopics) ? metadata.articleTopics : undefined;
    const normalizedMetadata = {
      ...metadata,
      // Only the local page resolver may issue a revision-bound place. A
      // provider or an older cached article cannot supply the derived path.
      articlePlace: undefined,
      articleTopics: incomingArticleTopics || classifyArticleTopics({ title, snippet: summary }),
      sourceRevisionKey,
      observationIdentityVersion: 2,
    };
    const articleIdentity = canonicalNewsArticleIdentity({ url: normalizedUrl, title, publisher });
    const storyKey = canonicalNewsStoryIdentity({
      title,
      storyKey: normalizeCanonicalNewsStoryKey(input.storyKey),
      topic,
    });
    // Structured semantic evidence is revision-significant even when the
    // visible article text is unchanged. Image URLs remain intentionally
    // excluded so image-only discoveries still upgrade in place.
    const contentHash = sha256({
      title,
      summary,
      content,
      publisher,
      publishedAt,
      language,
      articleTopicInputRevisionDigest: incomingArticleTopics?.inputRevisionDigest || null,
    });
    const sourceObservationIdentity = {
      provider,
      producerId,
      externalId: input.externalId || null,
      normalizedUrl,
      title,
      publisher,
      publishedAt,
    };
    const legacyObservationFingerprint = sha256(sourceObservationIdentity);
    // The source identity identifies an observation stream; the content hash
    // selects its revision. Image URLs intentionally stay out of this key so
    // a later hero-image discovery upgrades the existing revision in place.
    const observationFingerprint = sha256({
      version: 2,
      sourceObservationIdentity,
      sourceRevisionKey,
      contentHash,
    });

    return this.db.transaction(() => {
      const existingObservation = (this.db.prepare('SELECT * FROM intel_news_observations WHERE observation_fingerprint = ?')
        .get(observationFingerprint)
        || this.db.prepare('SELECT * FROM intel_news_observations WHERE observation_fingerprint = ?')
          .get(legacyObservationFingerprint)) as any;
      if (existingObservation) {
        let revision = this.canonicalNewsRevisionFromRow(this.db.prepare('SELECT * FROM intel_news_article_revisions WHERE id = ?').get(existingObservation.revision_id));
        // A legacy row without content in its fingerprint can represent an
        // older body for the same source identity. Continue through the normal
        // insert path so the existing canonical article receives a new
        // immutable revision instead of being incorrectly reused.
        if (revision.contentHash !== contentHash) {
          // fall through to article/revision/observation creation below
        } else {
        const observationMetadata = parseJson<Record<string, unknown>>(coldJson(this.db).text(existingObservation.metadata_json), {});
        const persistedArticleTopics = canonicalNewsArticleTopics(
          [incomingArticleTopics, observationMetadata.articleTopics, revision.metadata.articleTopics],
          { title: revision.title, snippet: revision.summary },
        );
        if (JSON.stringify(observationMetadata.articleTopics) !== JSON.stringify(persistedArticleTopics)) {
          existingObservation.metadata_json = coldJson(this.db).pack('news-metadata', stringify({ ...observationMetadata, articleTopics: persistedArticleTopics }));
          this.db.prepare('UPDATE intel_news_observations SET metadata_json = ? WHERE id = ?').run(existingObservation.metadata_json, existingObservation.id);
        }
        const newImageUrl = incomingImageUrl;
        if (isAppStockNewsImageUrl(revision.imageUrl) || (
          newImageUrl && !newImageUrl.includes('unsplash.com') && (!revision.imageUrl || revision.imageUrl.includes('unsplash.com'))
        )) {
          this.db.prepare('UPDATE intel_news_article_revisions SET image_url = ? WHERE id = ?').run(newImageUrl, revision.id);
          revision = { ...revision, imageUrl: newImageUrl };
        }
        const article = this.canonicalNewsArticleFromRow(this.db.prepare('SELECT * FROM intel_news_articles WHERE id = ?').get(existingObservation.article_id));
        const story = this.canonicalNewsStoryFromRow(this.db.prepare('SELECT * FROM intel_news_stories WHERE id = ?').get(existingObservation.story_id));
        const projection = this.canonicalNewsProjectionFromRow(this.db.prepare('SELECT * FROM intel_news_memory_projections WHERE revision_id = ? AND projection_policy = ?').get(revision.id, 'candidate_only'));
        return {
          observation: this.canonicalNewsObservationFromRow(existingObservation), article, revision, story, projection,
          created: { observation: false, article: false, revision: false, story: false, projection: false },
        };
        }
      }

      const at = nowIso();
      let articleRow = this.db.prepare('SELECT * FROM intel_news_articles WHERE identity_key = ?').get(articleIdentity.identityKey) as any;
      // One story received both through an aggregator wrapper (Google News) and directly is one article with
      // several receipts. Reuse requires the same publisher, a specific headline, publication within two days,
      // and at least one side being a wrapper; two different direct links are never joined here.
      if (!articleRow && isSpecificNewsHeadline(title)) {
        const incomingWrapper = isAggregatorWrapperUrl(normalizedUrl);
        // A twin was published within two days of this one. The day it was received stands in the publisher's index; without
        // it every article of the publisher was opened for its headline (2.3 s cold, 21 Dec 2026). Two weeks leave room for a
        // page that its publisher dated anew; an older one stays in Possible duplicates (objectIdentityCandidates.ts). An
        // undated article is compared with those of the last 30 days.
        const published = Date.parse(publishedAt || ''), day = 86_400_000;
        const twinSince = new Date(Number.isFinite(published) ? Math.min(published, Date.now()) - 14 * day : Date.now() - 30 * day).toISOString();
        articleRow = this.db.prepare(`
          SELECT a.* FROM intel_news_articles a INDEXED BY idx_news_articles_publisher_identity JOIN intel_news_article_revisions r INDEXED BY idx_news_revisions_id_title ON r.id = a.current_revision_id
          WHERE a.publisher = ? AND a.created_at >= ? AND lower(trim(r.title)) = lower(trim(?))
            AND (? OR a.normalized_url LIKE 'https://news.google.com/%' OR a.identity_key LIKE 'headline:%')
            AND (r.published_at IS NULL OR ? IS NULL OR abs(julianday(r.published_at) - julianday(?)) <= 2)
          ORDER BY a.created_at LIMIT 1
        `).get(publisher, twinSince, title, incomingWrapper ? 1 : 0, publishedAt, publishedAt) as any;
        // A direct link replaces the wrapper as the article's readable URL; the identity key is unchanged.
        if (articleRow && !incomingWrapper && normalizedUrl && String(articleRow.normalized_url || '').startsWith('https://news.google.com/')) {
          this.db.prepare('UPDATE intel_news_articles SET normalized_url = ?, updated_at = ? WHERE id = ?').run(normalizedUrl, nowIso(), articleRow.id);
          articleRow = { ...articleRow, normalized_url: normalizedUrl };
        }
      }
      const createdArticle = !articleRow;
      const articleId = articleRow?.id || `news_article_${sha256(articleIdentity.identityKey).slice(0, 24)}`;
      if (!articleRow) {
        this.db.prepare(`
          INSERT INTO intel_news_articles
            (id, identity_key, normalized_url, publisher, current_revision_id, first_observed_at, last_observed_at,
             observation_count, revision_count, metadata_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, NULL, ?, ?, 0, 0, ?, ?, ?)
        `).run(articleId, articleIdentity.identityKey, articleIdentity.normalizedUrl, publisher, observedAt, observedAt, coldJson(this.db).pack('news-metadata', stringify(normalizedMetadata)), at, at);
        articleRow = this.db.prepare('SELECT * FROM intel_news_articles WHERE id = ?').get(articleId);
      }

      let revisionRow = this.db.prepare('SELECT * FROM intel_news_article_revisions WHERE article_id = ? AND content_hash = ?')
        .get(articleId, contentHash) as any;
      const createdRevision = !revisionRow;
      if (!revisionRow) {
        const revisionNumber = Number((this.db.prepare('SELECT MAX(revision_number) AS value FROM intel_news_article_revisions WHERE article_id = ?').get(articleId) as any)?.value || 0) + 1;
        const revisionId = `news_revision_${sha256(`${articleId}:${contentHash}`).slice(0, 24)}`;
        this.db.prepare(`
          INSERT INTO intel_news_article_revisions
            (id, article_id, revision_number, title, summary, content, publisher, published_at, image_url, language,
             content_hash, metadata_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(revisionId, articleId, revisionNumber, title, summary, content, publisher, publishedAt, incomingImageUrl, language, contentHash, this.revisionDetails(stringify(normalizedMetadata)), at);
        revisionRow = this.db.prepare('SELECT * FROM intel_news_article_revisions WHERE id = ?').get(revisionId);
        // The place sweep runs after this transaction; the signal only shortens its wait.
        signalNewsRevisionCreated({ articleId, revisionId, title, summary: summary.slice(0, 2000), publisher: normalizeCanonicalNewsText(input.publisher).slice(0, 200) || publisher, publishedAt, url: String(articleIdentity.normalizedUrl || normalizedUrl || ''), topic: topic || null });
      } else if (isAppStockNewsImageUrl(revisionRow.image_url) || (
        incomingImageUrl && !incomingImageUrl.includes('unsplash.com') && (!revisionRow.image_url || String(revisionRow.image_url).includes('unsplash.com'))
      )) {
        this.db.prepare('UPDATE intel_news_article_revisions SET image_url = ? WHERE id = ?').run(incomingImageUrl, revisionRow.id);
        revisionRow = { ...revisionRow, image_url: incomingImageUrl };
      }

      let storyRow = this.db.prepare('SELECT * FROM intel_news_stories WHERE story_key = ?').get(storyKey) as any;
      const createdStory = !storyRow;
      const storyId = storyRow?.id || `news_story_${sha256(storyKey).slice(0, 24)}`;
      if (!storyRow) {
        this.db.prepare(`
          INSERT INTO intel_news_stories
            (id, story_key, label, topic, first_observed_at, last_observed_at, article_count, metadata_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        `).run(storyId, storyKey, canonicalNewsStoryLabel(title), topic, observedAt, observedAt, stringify({}), at, at);
      }
      const existingMember = this.db.prepare('SELECT 1 FROM intel_news_story_members WHERE story_id = ? AND article_id = ?').get(storyId, articleId);
      this.db.prepare(`
        INSERT INTO intel_news_story_members (story_id, article_id, first_observed_at, last_observed_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(story_id, article_id) DO UPDATE SET last_observed_at = excluded.last_observed_at
      `).run(storyId, articleId, observedAt, observedAt);
      if (!existingMember) {
        this.db.prepare('UPDATE intel_news_stories SET article_count = article_count + 1, updated_at = ? WHERE id = ?').run(at, storyId);
      }
      this.db.prepare('UPDATE intel_news_stories SET last_observed_at = MAX(last_observed_at, ?), updated_at = ? WHERE id = ?')
        .run(observedAt, at, storyId);

      const observationId = `news_observation_${observationFingerprint.slice(0, 24)}`;
      this.db.prepare(`
        INSERT INTO intel_news_observations
          (id, provider, producer_id, external_id, raw_url, normalized_url, title, publisher, published_at, observed_at,
           observation_fingerprint, article_id, revision_id, story_id, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(observationId, provider, producerId, input.externalId || null, input.url || null, normalizedUrl, title, publisher, publishedAt, observedAt, observationFingerprint, articleId, revisionRow.id, storyId, coldJson(this.db).pack('news-metadata', stringify({ ...normalizedMetadata, articlePlace:metadata.articlePlace })), at);

      this.db.prepare(`
        UPDATE intel_news_articles
        SET normalized_url = COALESCE(normalized_url, ?), publisher = ?, current_revision_id = ?,
            last_observed_at = MAX(last_observed_at, ?), observation_count = observation_count + 1,
            revision_count = (SELECT COUNT(*) FROM intel_news_article_revisions WHERE article_id = ?),
            metadata_json = ?, updated_at = ?
        WHERE id = ?
      `).run(normalizedUrl, publisher, revisionRow.id, observedAt, articleId, coldJson(this.db).pack('news-metadata', stringify({ ...parseJson(coldJson(this.db).text(articleRow.metadata_json), {}), ...normalizedMetadata })), at, articleId);

      const projectionId = `news_projection_${sha256(`${revisionRow.id}:candidate_only`).slice(0, 24)}`;
      const projectionInsert = this.db.prepare(`
        INSERT OR IGNORE INTO intel_news_memory_projections
          (id, revision_id, projection_policy, status, world_memory_source_id, error, created_at, updated_at)
        VALUES (?, ?, 'candidate_only', 'pending', NULL, NULL, ?, ?)
      `).run(projectionId, revisionRow.id, at, at);

      return {
        observation: this.canonicalNewsObservationFromRow(this.db.prepare('SELECT * FROM intel_news_observations WHERE id = ?').get(observationId)),
        article: this.canonicalNewsArticleFromRow(this.db.prepare('SELECT * FROM intel_news_articles WHERE id = ?').get(articleId)),
        revision: this.canonicalNewsRevisionFromRow(revisionRow),
        story: this.canonicalNewsStoryFromRow(this.db.prepare('SELECT * FROM intel_news_stories WHERE id = ?').get(storyId)),
        projection: this.canonicalNewsProjectionFromRow(this.db.prepare('SELECT * FROM intel_news_memory_projections WHERE revision_id = ? AND projection_policy = ?').get(revisionRow.id, 'candidate_only')),
        created: {
          observation: true,
          article: createdArticle,
          revision: createdRevision,
          story: createdStory,
          projection: projectionInsert.changes > 0,
        },
      };
    })();
  }

  listCanonicalNewsArticles(input: { id?: string; query?: string; topic?: string; limit?: number; offset?: number } = {}): CanonicalNewsListResult {
    const clauses = ['article.current_revision_id IS NOT NULL'];
    const params: unknown[] = [];
    if (input.id) { clauses.push('article.id = ?'); params.push(input.id); }
    if (input.query?.trim()) {
      const like = `%${normalizeCanonicalNewsText(input.query).toLowerCase()}%`;
      clauses.push('(lower(revision.title) LIKE ? OR lower(revision.summary) LIKE ? OR lower(revision.publisher) LIKE ?)');
      params.push(like, like, like);
    }
    if (input.topic?.trim()) {
      clauses.push('story.topic = ?');
      params.push(normalizeCanonicalNewsFeedTopic(input.topic) || input.topic.trim());
    }
    const where = clauses.join(' AND ');
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 500));
    const offset = Math.max(0, Number(input.offset || 0));
    const from = `FROM intel_news_articles article
      JOIN intel_news_article_revisions revision ON revision.id = article.current_revision_id
      JOIN intel_news_story_members member ON member.article_id = article.id
      JOIN intel_news_stories story ON story.id = member.story_id`;
    const rows = this.db.prepare(`
      SELECT article.*, revision.id AS revision_row_id, revision.article_id AS revision_article_id,
        revision.revision_number, revision.title, revision.summary, revision.content, revision.publisher AS revision_publisher,
        revision.published_at, revision.image_url, revision.language, revision.content_hash,
        revision.metadata_json AS revision_metadata_json, revision.created_at AS revision_created_at,
        story.id AS story_id, story.label AS story_label
      ${from}
      WHERE ${where}
      ORDER BY article.last_observed_at DESC, article.updated_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as any[];
    const total = Number((this.db.prepare(`SELECT COUNT(DISTINCT article.id) AS value ${from} WHERE ${where}`).get(...params) as any)?.value || 0);
    return {
      articles: rows.map((row) => ({
        ...this.canonicalNewsArticleFromRow(row),
        revision: this.canonicalNewsRevisionFromRow({
          id: row.revision_row_id,
          article_id: row.revision_article_id,
          revision_number: row.revision_number,
          title: row.title,
          summary: row.summary,
          content: row.content,
          publisher: row.revision_publisher,
          published_at: row.published_at,
          image_url: row.image_url,
          language: row.language,
          content_hash: row.content_hash,
          metadata_json: row.revision_metadata_json,
          created_at: row.revision_created_at,
        }),
        storyId: String(row.story_id),
        storyLabel: String(row.story_label),
      })),
      total,
    };
  }

  resolveCanonicalFeedReferences(inputs:FeedReferenceInput[]){return resolveCanonicalFeedReferences(this.db,inputs);}
  readLiveCanonicalFeedReferences(){return readLiveCanonicalFeedReferences(this.db);}
  /** The stored story of each handed-off article and its other current reports (canonicalNewsStoryReferences). */
  readCanonicalNewsStories(inputs:readonly StoryReferenceInput[]){return readCanonicalNewsStories(this.db,inputs);}
  retainReaderSourceSnapshot(reference:import('../../../shared/newsHandoff').NewsReference,parsed:import('../../../features/article-reader/contracts/readerArticle').ParsedArticle){return retainReaderSourceSnapshot(this.db,this,reference,parsed);}
  readReaderSourceSnapshot(reference:import('../../../shared/newsHandoff').NewsReference,namespace?:string){return readReaderSourceSnapshot(this.db,this,reference,namespace);}

  /** Publisher media discovery enriches the exact existing News revision. It
   * creates neither another publication nor an extra corroborating source. */
  retainCanonicalNewsImage(input:{articleId:string;revisionId:string;sourceUrl:string;imageUrl:string}){
    let image:URL;try{image=new URL(input.imageUrl);}catch{return null;}
    if(image.protocol!=='https:'||image.username||image.password||input.imageUrl.length>2048||isAppStockNewsImageUrl(input.imageUrl))return null;
    return this.db.transaction(()=>{
      const current=resolveCanonicalFeedReferences(this.db,[{id:input.articleId,url:input.sourceUrl}])[0];
      if(current.status!=='available'||current.articleId!==input.articleId||current.revisionId!==input.revisionId||current.url!==normalizeCanonicalNewsUrl(input.sourceUrl))return null;
      if(current.image&&!isAppStockNewsImageUrl(current.image))return current.image;
      const at=nowIso(),receipt=stringify({sourceUrl:current.url,observedAt:at,method:'publisher-page-media'});
      this.db.prepare("UPDATE intel_news_article_revisions SET image_url=?,metadata_json=json_set(cold_text(metadata_json),'$.imageDiscovery',json(?)) WHERE id=?").run(input.imageUrl,receipt,input.revisionId);
      // The unary + keeps status and kind from choosing the index: nearly every row is 'projected', so that index read the whole
      // table and one picture held the app for 9.5 s (21 Dec 2026). The revision finds its one or two rows directly.
      this.db.prepare(`UPDATE intel_world_memory_sources SET metadata_json=json_set(metadata_json,'$.imageUrl',?,'$.imageDiscovery',json(?)),updated_at=?
        WHERE id IN(SELECT world_memory_source_id FROM intel_news_memory_projections WHERE revision_id=? AND +status='projected' AND +review_status='approved')
          AND deleted_at IS NULL AND quarantine_status='clear'`).run(input.imageUrl,receipt,at,input.revisionId);
      this.db.prepare(`UPDATE intel_world_memory_objects SET metadata_json=json_set(metadata_json,'$.imageUrl',?,'$.imageDiscovery',json(?)),updated_at=?,revision=revision+1
        WHERE id IN(SELECT d.canonical_target_id FROM intel_news_memory_projections p CROSS JOIN intel_world_memory_promotion_decisions d INDEXED BY idx_memory_promotion_batch_target ON d.batch_id=p.promotion_batch_id AND d.candidate_type='object' WHERE p.revision_id=? AND +p.status='projected' AND +p.review_status='approved')
          AND +kind='evidence' AND json_extract(metadata_json,'$.canonicalRevisionId')=? AND +deleted_at IS NULL AND review_status!='rejected' AND quarantine_status='clear'`).run(input.imageUrl,receipt,at,input.revisionId,input.revisionId);
      return input.imageUrl;
    })();
  }

  private canonicalNewsProjectionEventFromRow(row: any): CanonicalNewsProjectionEvent {
    return {
      id: String(row.id),
      projectionId: String(row.projection_id),
      sequence: Number(row.sequence || 0),
      eventType: row.event_type,
      actor: String(row.actor),
      reason: String(row.reason || ''),
      details: parseJson<Record<string, unknown>>(coldJson(this.db).text(row.details_json), {}),
      createdAt: String(row.created_at),
    };
  }

  private appendCanonicalNewsProjectionEvent(input: {
    projectionId: string;
    eventType: CanonicalNewsProjectionEvent['eventType'];
    actor: string;
    reason?: string;
    details?: Record<string, unknown>;
  }) {
    const eventId = id('news_projection_event');
    const at = nowIso();
    const sequence = Number((this.db.prepare(
      'SELECT COALESCE(MAX(sequence), 0) + 1 AS value FROM intel_news_memory_projection_events WHERE projection_id = ?',
    ).get(input.projectionId) as any)?.value || 1);
    this.db.prepare(`
      INSERT INTO intel_news_memory_projection_events
        (id, projection_id, sequence, event_type, actor, reason, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      eventId,
      input.projectionId,
      sequence,
      input.eventType,
      input.actor.slice(0, 160),
      String(input.reason || '').slice(0, 2_000),
      packNewsReceipt(this.db, 'projection-event', stringify(input.details || {})),
      at,
    );
    return this.canonicalNewsProjectionEventFromRow(
      this.db.prepare('SELECT * FROM intel_news_memory_projection_events WHERE id = ?').get(eventId),
    );
  }

  private canonicalNewsPublisherDomain(url?: string | null) {
    if (!url) return null;
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      if (!host || /^(?:cdn|images?|img|media|static|assets|i)\./i.test(host)) return null;
      return host;
    } catch {
      return null;
    }
  }

  private canonicalNewsProjectionQueueItemFromRow(
    row: any,
    context: {
      stories: CanonicalNewsRelatedStory[];
      observationStoryId?: string | null;
      observationStoryIds?: string[];
      observationProviders?: string[];
      observationCount?: number;
      includeContent?: boolean;
      bodyStored?: boolean;
    },
  ): CanonicalNewsProjectionQueueItem {
    const revision = this.canonicalNewsRevisionFromRow({
      id: row.revision_id,
      article_id: row.article_id,
      revision_number: row.revision_number,
      title: row.title,
      summary: row.summary,
      content: context.includeContent === false ? '' : row.content,
      publisher: row.revision_publisher,
      published_at: row.published_at,
      image_url: row.image_url,
      language: row.language,
      content_hash: row.content_hash,
      metadata_json: row.revision_metadata_json,
      created_at: row.revision_created_at,
    });
    const metadata = revision.metadata || {};
    const authority = selectCanonicalNewsStoryAuthority({
      stories: context.stories,
      observationStoryId: context.observationStoryId,
      observationStoryIds: context.observationStoryIds,
      coverageClusterId: typeof metadata.coverageClusterId === 'string' ? metadata.coverageClusterId : null,
      revisionTitle: revision.title,
    });
    const primary = authority.primary;
    const storedDisplayName = typeof metadata.publisherDisplayName === 'string' ? metadata.publisherDisplayName.trim() : '';
    const storedResolution = typeof metadata.publisherResolution === 'string' ? metadata.publisherResolution : '';
    const resolvedPublisher = resolveNewsPublisher({
      source: String(metadata.rawSourceLabel || revision.publisher || ''),
      sourceId: typeof metadata.sourceId === 'string' ? metadata.sourceId : undefined,
      provider: context.observationProviders?.[0],
      sourceUrl: typeof metadata.sourceUrl === 'string' ? metadata.sourceUrl : undefined,
      articleUrl: row.normalized_url || undefined,
      registeredName: storedDisplayName || undefined,
    });
    const publisherDisplayName = storedDisplayName && ['registered-feed', 'item-source', 'verified-domain'].includes(storedResolution)
      ? storedDisplayName
      : resolvedPublisher.displayName;
    const publisherResolution = storedDisplayName && ['registered-feed', 'item-source', 'verified-domain'].includes(storedResolution)
      ? storedResolution
      : resolvedPublisher.resolution;
    const storedBias = typeof metadata.biasRating === 'string' ? metadata.biasRating : '';
    const storedFactuality = typeof metadata.factualityRating === 'string' ? metadata.factualityRating : '';
    const resolvedRatings = resolveArticleSourceRatings({
      sourceId: typeof metadata.sourceId === 'string' ? metadata.sourceId : undefined,
      source: revision.publisher,
      provider: context.observationProviders?.[0],
      publisherDisplayName,
      publisherResolution,
    });
    const storedBasis = typeof metadata.sourceRatingBasis === 'string' ? metadata.sourceRatingBasis : '';
    const ratedStored = Boolean(storedBias && storedBias !== 'unknown' && storedFactuality && storedFactuality !== 'unknown');
    const biasRating = ratedStored ? storedBias : resolvedRatings.profile.bias;
    const factualityRating = ratedStored ? storedFactuality : resolvedRatings.profile.factuality;
    const sourceRatingBasis = ratedStored
      ? (storedBasis || resolvedRatings.basis)
      : resolvedRatings.basis;
    const sourceRatingStatus = (biasRating && biasRating !== 'unknown') || (factualityRating && factualityRating !== 'unknown')
      ? 'rated' as const
      : resolvedRatings.status;
    return {
      projection: this.canonicalNewsProjectionFromRow(row),
      articleId: String(row.article_id),
      identityKey: String(row.identity_key),
      normalizedUrl: row.normalized_url || null,
      revision,
      storyId: primary?.id || null,
      storyKey: primary?.storyKey || null,
      storyLabel: primary?.label || null,
      topic: primary?.topic || null,
      publisherDisplayName,
      publisherResolution,
      rawSourceLabel: typeof metadata.rawSourceLabel === 'string' ? metadata.rawSourceLabel : revision.publisher,
      publisherDomain: this.canonicalNewsPublisherDomain(
        (typeof metadata.sourceUrl === 'string' && metadata.sourceUrl)
        || row.normalized_url
        || null,
      ),
      sourceUrl: typeof metadata.sourceUrl === 'string' ? metadata.sourceUrl : null,
      sourceId: typeof metadata.sourceId === 'string' ? metadata.sourceId : null,
      bodyStored: context.bodyStored ?? Boolean(normalizeCanonicalNewsText(row.content)),
      biasRating,
      factualityRating,
      sourceRatingBasis,
      sourceRatingStatus,
      sourceRatingConfidence: Number.isFinite(Number(metadata.sourceRatingConfidence)) && ratedStored
        ? Number(metadata.sourceRatingConfidence)
        : resolvedRatings.confidence,
      relatedStories: authority.related,
      relatedStoryCount: authority.related.length,
      observationCount: context.observationCount ?? context.observationProviders?.length ?? 0,
      observationProviders: context.observationProviders || [],
      approvalEffect: CANONICAL_NEWS_APPROVAL_EFFECT,
    };
  }

  private canonicalNewsProjectionSelect(options: { includeContent?: boolean } = {}) {
    const contentSelect = options.includeContent === false
      ? 'CASE WHEN LENGTH(TRIM(revision.content)) > 0 THEN 1 ELSE 0 END AS body_stored, \'\' AS content'
      : 'CASE WHEN LENGTH(TRIM(revision.content)) > 0 THEN 1 ELSE 0 END AS body_stored, revision.content';
    return `
      SELECT projection.*,
        revision.article_id, revision.revision_number, revision.title, revision.summary, ${contentSelect},
        revision.publisher AS revision_publisher, revision.published_at, revision.image_url, revision.language,
        revision.content_hash, revision.metadata_json AS revision_metadata_json,
        revision.created_at AS revision_created_at,
        article.identity_key, article.normalized_url
      FROM intel_news_memory_projections projection
      JOIN intel_news_article_revisions revision ON revision.id = projection.revision_id
      JOIN intel_news_articles article ON article.id = revision.article_id
    `;
  }

  private hydrateCanonicalNewsProjectionRows(
    rows: any[],
    options: { includeContent?: boolean } = {},
  ): CanonicalNewsProjectionQueueItem[] {
    if (!rows.length) return [];
    const articleIds = [...new Set(rows.map((row) => String(row.article_id)))];
    const revisionIds = [...new Set(rows.map((row) => String(row.revision_id)))];
    const storyRows = articleIds.length
      ? this.db.prepare(`
          SELECT member.article_id, member.last_observed_at, story.id, story.story_key, story.label, story.topic
          FROM intel_news_story_members member
          JOIN intel_news_stories story ON story.id = member.story_id
          WHERE member.article_id IN (${articleIds.map(() => '?').join(',')})
        `).all(...articleIds) as any[]
      : [];
    const storiesByArticle = new Map<string, CanonicalNewsRelatedStory[]>();
    for (const storyRow of storyRows) {
      const list = storiesByArticle.get(String(storyRow.article_id)) || [];
      list.push({
        id: String(storyRow.id),
        storyKey: String(storyRow.story_key),
        label: String(storyRow.label),
        topic: storyRow.topic || null,
        lastObservedAt: storyRow.last_observed_at || null,
      });
      storiesByArticle.set(String(storyRow.article_id), list);
    }
    const observationRows = revisionIds.length
      ? this.db.prepare(`
          SELECT revision_id, story_id, provider, observed_at
          FROM intel_news_observations
          WHERE revision_id IN (${revisionIds.map(() => '?').join(',')})
          ORDER BY observed_at ASC
        `).all(...revisionIds) as any[]
      : [];
    const observationsByRevision = new Map<string, { storyId: string | null; storyIds: string[]; providers: string[]; count: number }>();
    for (const observation of observationRows) {
      const revisionId = String(observation.revision_id);
      const current = observationsByRevision.get(revisionId) || { storyId: null, storyIds: [], providers: [], count: 0 };
      current.count += 1;
      if (observation.story_id) {
        const storyId = String(observation.story_id);
        if (!current.storyId) current.storyId = storyId;
        if (!current.storyIds.includes(storyId)) current.storyIds.push(storyId);
      }
      const provider = String(observation.provider || '').trim();
      if (provider && !current.providers.includes(provider)) current.providers.push(provider);
      observationsByRevision.set(revisionId, current);
    }
    return rows.map((row) => {
      const observation = observationsByRevision.get(String(row.revision_id));
      return this.canonicalNewsProjectionQueueItemFromRow(row, {
        stories: storiesByArticle.get(String(row.article_id)) || [],
        observationStoryId: observation?.storyId || null,
        observationStoryIds: observation?.storyIds || [],
        observationProviders: observation?.providers || [],
        includeContent: options.includeContent !== false,
        bodyStored: Number(row.body_stored || 0) > 0 || Boolean(normalizeCanonicalNewsText(row.content)),
        observationCount: observation?.count || 0,
      });
    });
  }

  getCanonicalNewsProjectionQueue(input: {
    status?: string;
    reviewStatus?: string;
    query?: string;
    sort?: CanonicalNewsQueueSort | string;
    cursor?: string;
    limit?: number;
    includeId?: string;
  } = {}): CanonicalNewsProjectionQueuePage {
    const statuses = new Set(['pending', 'projected', 'skipped', 'failed']);
    const reviewStatuses = new Set(['pending', 'approved', 'rejected']);
    const status = statuses.has(String(input.status || 'pending')) ? String(input.status || 'pending') : 'pending';
    const reviewStatus = input.reviewStatus && reviewStatuses.has(String(input.reviewStatus))
      ? String(input.reviewStatus)
      : null;
    const sort = normalizeCanonicalNewsQueueSort(input.sort);
    const limit = Math.max(1, Math.min(Number(input.limit || 50), 200));
    const query = normalizeCanonicalNewsText(input.query).slice(0, 200);
    const cursor = decodeCanonicalNewsQueueCursor(input.cursor);
    const clauses = ['projection.status = ?'];
    const params: unknown[] = [status];
    if (reviewStatus) {
      clauses.push('projection.review_status = ?');
      params.push(reviewStatus);
    }
    if (query) {
      const like = `%${query.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
      clauses.push(`(
        revision.title LIKE ? ESCAPE '\\'
        OR revision.summary LIKE ? ESCAPE '\\'
        OR revision.publisher LIKE ? ESCAPE '\\'
        OR IFNULL(json_extract(cold_text(revision.metadata_json), '$.publisherDisplayName'), '') LIKE ? ESCAPE '\\'
      )`);
      params.push(like, like, like, like);
    }
    // Read the change counter before the rows, so a write between the two can only make a reader check again.
    const counted = this.canonicalNewsQueueCounts().filter((row) => row.status === status);
    const revision = counted.reduce((sum, row) => sum + Number(row.revision), 0);
    // The page walks its index in page order and stops after one page; CROSS JOIN keeps the projections outermost.
    const index = reviewStatus ? 'idx_news_projections_queue_keyset' : 'idx_news_projections_status_order';
    const from = `FROM intel_news_memory_projections projection INDEXED BY ${index}
      CROSS JOIN intel_news_article_revisions revision ON revision.id = projection.revision_id`;
    const pageClauses = [...clauses];
    const pageParams = [...params];
    if (cursor) {
      pageClauses.push(sort === 'oldest' ? '(projection.updated_at, projection.id) > (?, ?)' : '(projection.updated_at, projection.id) < (?, ?)');
      pageParams.push(cursor.updatedAt, cursor.id);
    }
    const order = sort === 'oldest'
      ? 'projection.updated_at ASC, projection.id ASC'
      : 'projection.updated_at DESC, projection.id DESC';
    const pageRows = this.db.prepare(`
      SELECT projection.id, projection.updated_at
      ${from}
      WHERE ${pageClauses.join(' AND ')}
      ORDER BY ${order}
      LIMIT ?
    `).all(...pageParams, limit + 1) as Array<{ id: string; updated_at: string }>;
    const hasNext = pageRows.length > limit;
    const pageIds = pageRows.slice(0, limit).map((row) => String(row.id));
    // Without a search the total is the kept tally. A search counts matching rows only up to a bound, so a common
    // word never reads every article; one page that holds every match needs no count at all.
    let total = counted.filter((row) => !reviewStatus || row.review_status === reviewStatus).reduce((sum, row) => sum + Number(row.n), 0);
    let totalCapped = false;
    if (query) {
      total = !cursor && !hasNext ? pageIds.length : Number((this.db.prepare(`
        SELECT COUNT(*) AS value FROM (SELECT 1 ${from} WHERE ${clauses.join(' AND ')} LIMIT ?)
      `).get(...params, CANONICAL_NEWS_QUEUE_SEARCH_COUNT_LIMIT + 1) as any)?.value || 0);
      totalCapped = total > CANONICAL_NEWS_QUEUE_SEARCH_COUNT_LIMIT;
      if (totalCapped) total = CANONICAL_NEWS_QUEUE_SEARCH_COUNT_LIMIT;
    }
    const hydrated = pageIds.length
      ? this.hydrateCanonicalNewsProjectionRows(this.db.prepare(`
          ${this.canonicalNewsProjectionSelect({ includeContent: false })}
          WHERE projection.id IN (${pageIds.map(() => '?').join(',')})
        `).all(...pageIds) as any[], { includeContent: false })
      : [];
    const byId = new Map(hydrated.map((item) => [item.projection.id, item]));
    const projections = pageIds.map((id) => byId.get(id)).filter(Boolean) as CanonicalNewsProjectionQueueItem[];
    const includeId = normalizeCanonicalNewsText(input.includeId).slice(0, 160);
    if (includeId && !projections.some((item) => item.projection.id === includeId)) {
      const extraRow = this.db.prepare(`
        ${this.canonicalNewsProjectionSelect({ includeContent: false })}
        WHERE projection.id = ?
        LIMIT 1
      `).get(includeId) as any;
      if (extraRow && String(extraRow.status) === status) {
        const [extra] = this.hydrateCanonicalNewsProjectionRows([extraRow], { includeContent: false });
        if (extra) projections.unshift(extra);
      }
    }
    const lastIncluded = pageRows[pageIds.length - 1];
    return {
      projections,
      total,
      ...(totalCapped ? { totalCapped } : {}),
      visible: projections.length,
      hasNext,
      nextCursor: hasNext && lastIncluded
        ? encodeCanonicalNewsQueueCursor({ updatedAt: lastIncluded.updated_at, id: String(lastIncluded.id) })
        : null,
      sort,
      revision,
    };
  }

  /** Per-status tallies and change counters kept by the migration 67 triggers; never reads the projections. */
  private canonicalNewsQueueCounts() {
    return this.db.prepare('SELECT status, review_status, n, revision FROM intel_news_projection_queue_counts').all() as Array<{ status: string; review_status: string; n: number; revision: number }>;
  }

  getCanonicalNewsProjectionQueueSummary(): CanonicalNewsProjectionQueueSummary {
    // Tallies are kept per write (migration 67): counting by status read the whole index on every open, 1.1 s cold
    // on a 112,200-projection fixture. The oldest waiting date reads one entry of its partial index.
    const groups = this.canonicalNewsQueueCounts();
    const sum = (match: (row: { status: string; review_status: string }) => boolean) => groups.reduce((total, row) => total + (match(row) ? Number(row.n) : 0), 0);
    const changes = (status: string) => groups.reduce((total, row) => total + (row.status === status ? Number(row.revision) : 0), 0);
    const oldest = this.db.prepare(`
      SELECT MIN(created_at) AS value FROM intel_news_memory_projections INDEXED BY idx_news_projections_waiting_since
      WHERE status = 'pending' AND review_status = 'pending'
    `).get() as { value: string | null } | undefined;
    const totals = {
      total: sum(() => true), pending: sum((row) => row.status === 'pending'), projected: sum((row) => row.status === 'projected'),
      skipped: sum((row) => row.status === 'skipped'), failed: sum((row) => row.status === 'failed'),
      awaiting_review: sum((row) => row.status === 'pending' && row.review_status === 'pending'),
      approved: sum((row) => row.review_status === 'approved'), rejected: sum((row) => row.review_status === 'rejected'), oldest_pending_at: oldest?.value || null,
    };
    return {
      total: Number(totals?.total || 0),
      pending: Number(totals?.pending || 0),
      projected: Number(totals?.projected || 0),
      skipped: Number(totals?.skipped || 0),
      failed: Number(totals?.failed || 0),
      awaitingReview: Number(totals?.awaiting_review || 0),
      approved: Number(totals?.approved || 0),
      rejected: Number(totals?.rejected || 0),
      oldestPendingAt: totals?.oldest_pending_at || null,
      revisions: { pending: changes('pending'), projected: changes('projected'), skipped: changes('skipped'), failed: changes('failed') },
      rollout: {
        mode: 'operator_review',
        automaticProjectionEnabled: false,
        legacyClientProjectionEnabled: false,
      },
    };
  }

  /** Projections of current article revisions that automatic delivery still has to review or promote. */
  /** Current articles still waiting for Memory (30 Nov 2026). Each of the three states is read through its own index,
   * oldest first; the single OR over all of them read every projection and revision (11.9 s cold on a clone of the
   * operator store) on the writer's thread. Articles that failed before come last and at most five at a time, so they
   * can never hold back the articles that only wait. */
  readCanonicalNewsReconcilePlan(limit: number, count = true): { ids: string[]; remaining: number; counted: boolean } {
    const bounded = Math.max(1, Math.min(60, Math.floor(Number(limit) || 20)));
    const current = `JOIN intel_news_article_revisions revision INDEXED BY idx_news_revision_display ON revision.id = projection.revision_id
      JOIN intel_news_articles article ON article.id = revision.article_id
      WHERE projection.revision_id = article.current_revision_id AND projection.review_status <> 'rejected'`;
    const states = [
      `intel_news_memory_projections projection INDEXED BY idx_news_projections_queue_keyset ${current} AND projection.status = 'pending' AND projection.review_status = 'pending'`,
      `intel_news_memory_projections projection INDEXED BY idx_news_projection_promotion_batch ${current} AND projection.promotion_batch_id IS NULL AND projection.status = 'projected'`,
      `intel_news_memory_projections projection INDEXED BY idx_news_projections_status_order ${current} AND projection.status = 'failed' AND projection.reviewed_by = 'server-policy:canonical-news-auto-project-v1'`,
    ];
    const ids: string[] = [];
    let remaining = 0, more = false;
    for (const [index, state] of states.entries()) {
      // Failed articles keep up to three places of a full run, so a long backlog does not put them off for hours.
      const take = index === 2 ? Math.min(5, bounded - ids.length) : bounded - ids.length - (bounded >= 10 ? 3 : 0);
      // One more than it takes says whether others wait, so a short queue is known without a count.
      const rows = (this.db.prepare(`SELECT projection.id FROM ${state} ORDER BY projection.updated_at ASC, projection.id ASC LIMIT ?`).all(Math.max(0, take) + 1) as Array<{ id: string }>).map((row) => String(row.id));
      ids.push(...rows.slice(0, Math.max(0, take)));
      if (rows.length <= take) remaining += rows.length;
      else {
        more = true;
        // Without a count, "at least so many": the caller keeps the last count (newsWaiting).
        remaining += count ? Number((this.db.prepare(`SELECT COUNT(*) AS value FROM ${state}`).get() as { value?: number } | undefined)?.value || 0) : rows.length;
      }
    }
    return { ids, remaining, counted: count || !more };
  }

  /** For an article that a feed brings again: true when it is reviewed and promoted already. The names in it are checked
   * as with every delivery; its text, history and stories, which a delivery reads four times, are left alone. */
  replayCanonicalNewsDelivery(receipt: CanonicalNewsProjectionReceipt): boolean {
    if (receipt.status !== 'projected' || receipt.reviewStatus === 'rejected' || !receipt.worldMemorySourceId || !receipt.promotionBatchId) return false;
    this.projectCanonicalNewsActors(receipt.id);
    return true;
  }

  /** Set by the read service, so the plan is read on its own connection and never on the writer's thread. */
  newsReconcilePlan: ((limit: number, count: boolean) => Promise<ReturnType<IntelRuntimeStore['readCanonicalNewsReconcilePlan']>>) | null = null;
  /** How many articles wait, from the last count less what joined since (22 Dec 2026). Every call used to count them all:
   * once a minute from the collector, and once per four articles while Global Feed was open. In this process only; a new
   * count is made after ten minutes, or when the kept one cannot be right. `empty` is the newest change of any delivery
   * when nothing waited: while it is the same, there is nothing to plan and no reader is started. */
  private newsWaiting: { left: number; at: number; empty?: string } = { left: 0, at: 0 };
  /** When a delivery of News into Memory last got this state: one look in an index. */
  newestNewsDelivery(status: 'pending' | 'projected' | 'failed'): string {
    return String((this.db.prepare('SELECT MAX(updated_at) at FROM intel_news_memory_projections INDEXED BY idx_news_projections_status_order WHERE status=?').get(status) as { at: string | null }).at || '');
  }

  /** Review (approve or retry) and promote one current projection, counting the outcome into `result`. */
  private reconcileOneCanonicalNewsProjection(projectionId: string, result: CanonicalNewsAutomaticReconciliationResult) {
    let detail = this.getCanonicalNewsProjectionDetail(projectionId);
    if (!detail) return;
    if (detail.item.projection.status !== 'projected') {
      try {
        const reviewed = this.reviewCanonicalNewsProjection(projectionId, {
          decision: detail.item.projection.status === 'failed' ? 'retry' : 'approve',
          deliveryMode: 'automatic_policy',
          operatorLabel: 'Automatic Global Feed delivery',
          reason: 'Reconcile the current canonical article under the enabled automatic delivery policy.',
        });
        if (reviewed.replayed) result.reused += 1;
        else result.projected += 1;
        detail = reviewed;
      } catch (error) {
        result.failed += 1;
        result.errors.push({
          projectionId,
          stage: 'review',
          message: normalizeCanonicalNewsText(error instanceof Error ? error.message : error).slice(0, 500),
        });
        return;
      }
    } else {
      result.reused += 1;
    }

    try {
      const promoted = this.promoteCanonicalNewsProjection(projectionId, {
        operatorLabel: 'Automatic Global Feed delivery',
        reason: 'Promote the reconciled current article into Unified Memory and Entity Catalog.',
      });
      if (promoted.replayed) result.reused += 1;
      else result.promoted += 1;
    } catch (error) {
      result.failed += 1;
      result.errors.push({
        projectionId,
        stage: 'promotion',
        message: normalizeCanonicalNewsText(error instanceof Error ? error.message : error).slice(0, 500),
      });
    }

  }

  reconcileCurrentCanonicalNewsAutomaticProjection(
    input: { limit?: number } = {},
  ): CanonicalNewsAutomaticReconciliationResult {
    const limit = Math.max(1, Math.min(60, Math.floor(Number(input.limit || 20))));
    const { ids } = this.readCanonicalNewsReconcilePlan(limit);
    const result: CanonicalNewsAutomaticReconciliationResult = { attempted: ids.length, projected: 0, promoted: 0, reused: 0, failed: 0, remaining: 0, errors: [] };
    for (const [index, projectionId] of ids.entries()) {
      if (this.feedRetention.pressure().paused) { result.attempted = index; break; }
      this.reconcileOneCanonicalNewsProjection(projectionId, result);
    }
    result.remaining = this.readCanonicalNewsReconcilePlan(1).remaining;
    return result;
  }

  private canonicalNewsReconcileRunning: Promise<CanonicalNewsAutomaticReconciliationResult> | null = null;
  /** The same reconcile, one projection per event-loop turn (23 Nov: up to 20 s of blocked requests). A call made
   * while one is running shares that run instead of reviewing the same projections twice.
   *
   * `pause` runs before each projection. The server passes `yieldToForeground` (17 Dec 2026): one projection is one
   * commit of up to seconds on a cold store, and with only a turn of the event loop between them a search or a Reader
   * opened meanwhile waited behind one projection for each of its own steps (each await, each internal request). */
  reconcileCurrentCanonicalNewsAutomaticProjectionInSlices(input: { limit?: number; pause?: () => Promise<void> } = {}): Promise<CanonicalNewsAutomaticReconciliationResult> {
    if (this.feedRetention.pressure().paused) return Promise.resolve({attempted:0,projected:0,promoted:0,reused:0,failed:0,remaining:this.newsWaiting.left,errors:[]});
    if (this.canonicalNewsReconcileRunning) return this.canonicalNewsReconcileRunning;
    const pause = input.pause ?? (() => new Promise<void>((resolve) => setImmediate(resolve)));
    const run = namedBackgroundWork('news-projection', async () => {
      const limit = Math.max(1, Math.min(60, Math.floor(Number(input.limit || 20))));
      const mark = (['pending', 'projected', 'failed'] as const).map((status) => this.newestNewsDelivery(status)).join('|'), known = this.newsWaiting;
      if (known.empty === mark) return { attempted: 0, projected: 0, promoted: 0, reused: 0, failed: 0, remaining: 0, errors: [] };
      const count = Date.now() - known.at > 600_000;
      const plan = this.newsReconcilePlan ? await this.newsReconcilePlan(limit, count) : this.readCanonicalNewsReconcilePlan(limit, count);
      const { ids } = plan, remaining = plan.counted ? plan.remaining : Math.max(plan.remaining, known.left);
      const result: CanonicalNewsAutomaticReconciliationResult = { attempted: ids.length, projected: 0, promoted: 0, reused: 0, failed: 0, remaining: 0, errors: [] };
      for (const [index, projectionId] of ids.entries()) {
        if (index > 0 || input.pause) await pause();
        if (this.feedRetention.pressure().paused) { result.attempted=index; break; }
        const part: CanonicalNewsAutomaticReconciliationResult = this.inOneCommit(() => {
          const own: CanonicalNewsAutomaticReconciliationResult = { attempted: 0, projected: 0, promoted: 0, reused: 0, failed: 0, remaining: 0, errors: [] };
          this.reconcileOneCanonicalNewsProjection(projectionId, own);
          return own;
        });
        for (const field of ['projected', 'promoted', 'reused', 'failed'] as const) result[field] += part[field];
        result.errors.push(...part.errors);
      }
      // What the plan counted less what this run admitted; a failed article still waits.
      result.remaining = Math.max(0, remaining - (result.attempted - result.failed));
      this.newsWaiting = { left: result.remaining, at: plan.counted ? Date.now() : known.at, ...(ids.length ? {} : { empty: mark }) };
      return result;
    });
    this.canonicalNewsReconcileRunning = run;
    const clear = () => { if (this.canonicalNewsReconcileRunning === run) this.canonicalNewsReconcileRunning = null; };
    run.then(clear, clear);
    return run;
  }

  getCanonicalNewsProjectionDetail(projectionId: string): CanonicalNewsProjectionDetail | null {
    const row = this.db.prepare(`
      ${this.canonicalNewsProjectionSelect({ includeContent: true })}
      WHERE projection.id = ?
      LIMIT 1
    `).get(projectionId) as any;
    if (!row) return null;
    const [item] = this.hydrateCanonicalNewsProjectionRows([row], { includeContent: true });
    if (!item) return null;
    const events = (this.db.prepare(`
      SELECT * FROM intel_news_memory_projection_events
      WHERE projection_id = ?
      ORDER BY sequence ASC
    `).all(projectionId) as any[]).map((eventRow) => this.canonicalNewsProjectionEventFromRow(eventRow));
    const eventCompaction = projectionEventCompaction(this.db, projectionId);
    return eventCompaction ? { item, events, eventCompaction } : { item, events };
  }

  /** Bounded Memory storage maintenance on this connection (storage/storageMaintenance.ts): the codec migration of
   * older promotion receipts and, when the owner turned it on, projection-event retention. */
  runStorageMaintenance(options: Parameters<typeof runMemoryStorageMaintenance>[1] = {}) {
    if (!options.signal?.aborted) this.feedRetention.sweep(options.now);
    return runMemoryStorageMaintenance(this.db, { payloads: this.sourcePayloads, organizations: rest => repairSplitOrganizations(this.db, input => this.mergeWorldMemoryObjects(input), rest), ...options });
  }
  /** Local, Google Drive and total sizes of Memory storage (coldTier/coldTier.ts). */
  storageUsage(cache: ColdSegmentCache) { return { ...coldTierUsage(this.db, this.path, cache), savedCopies: { bytes: this.memoryPayloadBytes(), limitBytes: PAYLOAD_LIMIT_BYTES } }; }
  /** One receipt's admission payload, local or fetched from the Google Drive cold tier. */
  readStagingBatchPayload(batchId: string, cold: ColdTierContext, signal?: AbortSignal) { return readStagingBatchPayload(this.db, batchId, cold, signal); }
  readStorageSettings() { return readStorageSettings(this.db); }
  saveStorageSettings(patch: unknown) { return saveStorageSettings(this.db, patch); }

  /** Backlog item 6: the apps that contributed live retained sources, for the Library's origin
   * filter. One stream with an origin facet: no per-app store or copy. A skip-scan of the
   * lookup index: grouping reads every large row (about 8 s cold on the operator's data). */
  /** One retained article's versions, oldest first. Lengths only: bodies stay with the revisions. */
  readArticleRevisions(articleId:string):ArticleRevisionRow[]{
    return this.db.prepare(`SELECT id,revision_number revision,title,length(summary) summaryLength,length(content) contentLength,published_at publishedAt,created_at retainedAt
      FROM intel_news_article_revisions WHERE article_id=? ORDER BY revision_number LIMIT 30`).all(articleId) as ArticleRevisionRow[];
  }

  /** What Memory holds, by the app and kind of source it came from. Counts only live, clear sources. */
  readMemoryFlowSummary():{flows:Array<{app:string;kind:string;sources:number;latestAt:number}>;objects:number;relations:number;totalSources:number;totalGroups:number}{
    const flows=this.db.prepare(`SELECT source_app app,source_kind kind,count(*) sources,max(created_at) latestAt FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary
      WHERE deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND source_app>'' GROUP BY source_app,source_kind ORDER BY sources DESC LIMIT 60`).all() as Array<{app:string;kind:string;sources:number;latestAt:number}>;
    const count=(table:string)=>(this.db.prepare(`SELECT count(*) n FROM ${table} WHERE deleted_at IS NULL`).get() as {n:number}).n;
    // The chart shows the 60 largest groups; the totals cover every group so a capped list is never read as all (4 Dec 2026).
    const totals=flows.length<60?{totalSources:flows.reduce((sum,flow)=>sum+flow.sources,0),totalGroups:flows.length}
      :this.db.prepare(`SELECT count(*) totalSources,count(DISTINCT source_app||char(1)||source_kind) totalGroups FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary
        WHERE deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND source_app>''`).get() as {totalSources:number;totalGroups:number};
    return {flows,objects:count('intel_world_memory_objects'),relations:count('intel_world_memory_relations'),...totals};
  }

  /** Whether anything is kept at all. The start screen asks this at every start; the facets below count every source for it (1.1 s). */
  hasLiveMemorySource(): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM intel_world_memory_sources WHERE deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND source_app>'' LIMIT 1").get());
  }

  /** Canonical origin facets over live retained receipts, not display-object counts: from the tally that is kept with each
   * write (storage/sourceAppCounts.ts). Until an existing store is counted, the live-source index is grouped as before,
   * which reads all of it: `memoryOriginsKept` is false and the read worker does it. */
  readMemoryOrigins(after=''): {origins:string[];counts:Record<string,number>;next:string|null} {
    return this.withWorldMemoryReadSnapshot(()=>{
      const rows=this.db.prepare(this.memoryOriginsKept()?'SELECT source_app app,n sources FROM intel_world_memory_source_apps WHERE source_app>? AND n>0 ORDER BY source_app LIMIT 61':`SELECT source_app app,count(*) sources
        FROM intel_world_memory_sources INDEXED BY idx_world_memory_sources_live_summary
        WHERE deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND source_app>?
        GROUP BY source_app ORDER BY source_app LIMIT 61`).all(after) as Array<{app:string;sources:number}>;
      const page=rows.slice(0,60);
      return {origins:page.map(row=>row.app),counts:Object.fromEntries(page.map(row=>[row.app,row.sources])),next:rows.length>60?page.at(-1)!.app:null};
    });
  }
  memoryOriginsKept(): boolean { return sourceAppCountsComplete(this.db); }

  /** F-008: one bounded page of retained News revisions for the place run
   * (articlePlaceMaintenance.ts, which owns the resolver so this store and its read worker
   * never load the city catalogue). onlyMissing skips revisions at the current resolver. */
  readCanonicalNewsPlacePage(input: { limit: number; cursor?: string; onlyMissing?: boolean; afterRowid?: number }) {
    const isCurrent = placeIndexCurrent(this.db);
    if (input.afterRowid !== undefined) {
      // Background upkeep walks the table in storage order (24 Nov 2026): ordering by created_at has no index, so
      // each page read and sorted every revision, bodies included (seconds per page on 67,000 revisions).
      const rows = this.db.prepare(`
        SELECT rowid AS row_key, id, title, summary, substr(content,1,${ARTICLE_PLACE_CONTENT_BOUND}) AS content, publisher, metadata_json, created_at
        FROM intel_news_article_revisions WHERE rowid > ? ORDER BY rowid LIMIT ?
      `).all(Math.max(0, Math.floor(input.afterRowid)), input.limit + 1) as any[];
      const page = rows.slice(0, input.limit), last = page[page.length - 1];
      return { hasMore: rows.length > input.limit, nextCursor: null, nextRowid: last ? Number(last.row_key) : Math.max(0, Math.floor(input.afterRowid)),
        revisions: page.map((row) => {
          const metadata = parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {});
          return { id: String(row.id), title: String(row.title || ''), summary: String(row.summary || ''), content: String(row.content || ''), publisher: String(row.publisher || ''),
            category: typeof metadata.category === 'string' ? metadata.category : undefined, tags: Array.isArray(metadata.tags) ? metadata.tags.map(String) : undefined, current: isCurrent(row.id,metadata.articlePlace) };
        }) };
    }
    const cursor = decodeCanonicalNewsRevisionCursor(input.cursor);
    const clauses = [
      ...(cursor ? ['(created_at > ? OR (created_at = ? AND id > ?))'] : []),
      ...(input.onlyMissing ? [`(COALESCE(json_extract(cold_text(metadata_json),'$.articlePlace.resolverVersion'),'') <> ?
        OR COALESCE(json_array_length(cold_text(metadata_json),'$.articlePlace.place.placePath'),0)
        <> (SELECT count(*) FROM intel_news_place_index WHERE revision_id=intel_news_article_revisions.id AND resolver=?))`] : []),
    ];
    const rows = this.db.prepare(`
      SELECT id, title, summary, substr(content,1,${ARTICLE_PLACE_CONTENT_BOUND}) AS content, publisher, metadata_json, created_at
      FROM intel_news_article_revisions
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY created_at ASC, id ASC
      LIMIT ?
    `).all(...(cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : []), ...(input.onlyMissing ? [ARTICLE_PLACE_RESOLVER_VERSION, ARTICLE_PLACE_RESOLVER_VERSION] : []), input.limit + 1) as any[];
    const hasMore = rows.length > input.limit;
    const page = rows.slice(0, input.limit);
    const last = page[page.length - 1];
    return {
      hasMore,
      nextCursor: hasMore && last ? encodeCanonicalNewsRevisionCursor({ createdAt: String(last.created_at), id: String(last.id) }) : null,
      revisions: page.map((row) => {
        const metadata = parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {});
        return { id: String(row.id), title: String(row.title || ''), summary: String(row.summary || ''), content: String(row.content || ''), publisher: String(row.publisher || ''),
          category: typeof metadata.category === 'string' ? metadata.category : undefined, tags: Array.isArray(metadata.tags) ? metadata.tags.map(String) : undefined, current: isCurrent(row.id,metadata.articlePlace) };
      }),
    };
  }

  /** What at least two of these stories' retained articles are linked to (Ask Map's Relations view). Read only. */
  readSharedArticleLinks(stories: readonly StoryRef[]) { return readSharedArticleLinks(this.db, stories); }

  /** Retained article places for many revisions in one read (bounded by the caller). */
  readCanonicalNewsRevisionPlaces(revisionIds: readonly string[]): Map<string, unknown> {
    const places = new Map<string, unknown>();
    for (let index = 0; index < revisionIds.length; index += 400) {
      const chunk = revisionIds.slice(index, index + 400);
      if (!chunk.length) continue;
      const rows = this.db.prepare(`SELECT revision.id, json_extract(cold_text(revision.metadata_json),'$.articlePlace') AS place
        FROM intel_news_article_revisions revision
        CROSS JOIN intel_news_memory_projections projection ON projection.revision_id=revision.id AND projection.projection_policy='candidate_only'
        LEFT JOIN intel_world_memory_sources receipt ON receipt.id=projection.world_memory_source_id
        WHERE revision.id IN (${chunk.map(() => '?').join(',')})
          AND coalesce(projection.review_status,'')<>'rejected'
          AND (projection.status='pending' OR (projection.status='projected' AND receipt.deleted_at IS NULL
            AND receipt.quarantine_status='clear' AND json_extract(receipt.metadata_json,'$.canonicalRevisionId')=revision.id
            AND coalesce(julianday(json_extract(receipt.metadata_json,'$.policyEnvelope.expiresAt'))<=julianday('now'),0)=0))`).all(...chunk) as Array<{ id: string; place: string | null }>;
      for (const row of rows) if (row.place) places.set(row.id, parseJson<unknown>(row.place, null));
    }
    return places;
  }

  /** The retained article place of one revision (read only; null when none is retained). */
  readCanonicalNewsRevisionPlace(revisionId: string): unknown {
    const row = this.db.prepare('SELECT metadata_json FROM intel_news_article_revisions WHERE id = ?').get(revisionId) as { metadata_json?: string } | undefined;
    return row ? parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {}).articlePlace ?? null : null;
  }

  /** A revision's details as they are stored: packed, or text where packing gains nothing (storage/coldJson.ts). */
  private revisionDetails(text: string): string | Buffer { return PACK_REVISION_DETAILS ? coldJson(this.db).pack('news-metadata', text) : text; }

  /** Derived, versioned metadata beside articleTopics; revision text and identity are untouched. */
  writeCanonicalNewsRevisionPlaces(places: Array<{ revisionId: string; articlePlace: ArticlePlaceResult }>) {
    const read = this.db.prepare(`SELECT metadata_json, title, summary, substr(content,1,${ARTICLE_PLACE_CONTENT_BOUND}) AS content, publisher
      FROM intel_news_article_revisions WHERE id = ?`);
    const update = this.db.prepare('UPDATE intel_news_article_revisions SET metadata_json = ? WHERE id = ?');
    const index = placeIndexWriter(this.db);
    this.db.transaction(() => {
      for (const { revisionId, articlePlace } of places) {
        const row = read.get(revisionId) as { metadata_json?: string; title:string; summary:string; content:string; publisher:string } | undefined;
        if (!row || !isCurrentArticlePlace(articlePlace)) continue;
        const metadata = parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {});
        if (articlePlace.place?.placePath) {
          // Reject a result copied from a different revision. Never turn a
          // stale answer, tag or publisher hint into indexed source evidence.
          const digest = articlePlaceInputDigest({ title:row.title, summary:row.summary, content:row.content, source:row.publisher,
            category: typeof metadata.category==='string' ? metadata.category : undefined,
            tags: Array.isArray(metadata.tags) ? metadata.tags.map(String) : undefined });
          if (digest !== articlePlace.inputDigest || !articlePlace.place.spans.every(span =>
            row[span.field]?.slice(span.start,span.end) === span.text)) continue;
        }
        update.run(this.revisionDetails(stringify({ ...metadata, articlePlace })), revisionId);
        index(revisionId, articlePlace);
      }
    })();
  }

  recomputeCanonicalNewsRevisionTopics(input: {
    dryRun?: boolean;
    limit?: number;
    cursor?: string;
  } = {}): CanonicalNewsTopicBackfillResult {
    const dryRun = input.dryRun !== false;
    const limit = Math.max(1, Math.min(Number(input.limit || 500), 5_000));
    const cursor = decodeCanonicalNewsRevisionCursor(input.cursor);
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (cursor) {
      clauses.push('(created_at > ? OR (created_at = ? AND id > ?))');
      params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const rows = this.db.prepare(`
      SELECT id, title, summary, metadata_json, created_at
      FROM intel_news_article_revisions
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY created_at ASC, id ASC
      LIMIT ?
    `).all(...params, limit + 1) as any[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const result: CanonicalNewsTopicBackfillResult = {
      dryRun,
      scanned: page.length,
      updated: 0,
      unchanged: 0,
      skipped: 0,
      hasMore,
      nextCursor: null,
      complete: !hasMore,
    };
    const update = this.db.prepare('UPDATE intel_news_article_revisions SET metadata_json = ? WHERE id = ?');
    const apply = () => {
      for (const row of page) {
        const metadata = parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {});
        const existing = metadata.articleTopics;
        if (isCurrentArticleTopicResult(existing)) {
          result.unchanged += 1;
          continue;
        }
        const title = String(row.title || '');
        const snippet = String(row.summary || '');
        if (!title.trim() && !snippet.trim()) {
          result.skipped += 1;
          continue;
        }
        const next = classifyArticleTopics({
          title,
          snippet,
        });
        if (JSON.stringify(existing || null) === JSON.stringify(next)) {
          result.unchanged += 1;
          continue;
        }
        result.updated += 1;
        if (!dryRun) {
          update.run(this.revisionDetails(stringify({ ...metadata, articleTopics: next, classifierVersion: ARTICLE_TOPIC_VERSION })), row.id);
        }
      }
    };
    if (dryRun) apply();
    else this.db.transaction(apply)();
    const last = page[page.length - 1];
    result.nextCursor = hasMore && last
      ? encodeCanonicalNewsRevisionCursor({ createdAt: String(last.created_at), id: String(last.id) })
      : null;
    result.complete = !hasMore;
    return result;
  }

  private canonicalNewsProjectionSnapshots(sourceIds: readonly string[]): Map<string, CanonicalNewsExistingProjection> {
    const ids = [...new Set(sourceIds.map((value) => String(value || '').trim()).filter(Boolean))];
    const snapshots = new Map<string, CanonicalNewsExistingProjection>(ids.map((sourceId) => [sourceId, {
      sourceId,
      objects: [],
      relations: [],
    }]));
    if (!ids.length) return snapshots;
    const placeholders = ids.map(() => '?').join(', ');
    const relationRows = this.db.prepare(`
      SELECT
        relation.id,
        relation.source_object_id,
        relation.target_object_id,
        relation.relation_type,
        relation.origin_source_id,
        relation.metadata_json,
        relation.evidence_json,
        relationSource.source_id AS linked_source_id,
        relationSource.evidence_json AS source_evidence_json,
        relationSource.provenance_json AS source_provenance_json
      FROM intel_world_memory_relations relation
      LEFT JOIN intel_world_memory_relation_sources relationSource
        ON relationSource.relation_id = relation.id
       AND relationSource.source_id IN (${placeholders})
      WHERE relation.deleted_at IS NULL
        AND (
          relation.origin_source_id IN (${placeholders})
          OR json_extract(relation.metadata_json, '$.originSourceId') IN (${placeholders})
          OR relationSource.source_id IS NOT NULL
        )
    `).all(...ids, ...ids, ...ids) as any[];
    const topicUrisBySource = new Map<string, Set<string>>(ids.map((sourceId) => [sourceId, new Set<string>()]));
    const addUnique = <T extends { key: string }>(items: T[], item: T) => {
      if (!items.some((existing) => existing.key === item.key)) items.push(item);
    };
    const jsonEvidenceIds = (value: unknown): string[] => {
      const parsed = Array.isArray(value) ? value : [];
      return parsed.flatMap((entry) => {
        if (typeof entry === 'string') return entry.trim() ? [entry.trim()] : [];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
        const record = entry as Record<string, unknown>;
        return ['id', 'evidenceId', 'evidence_id'].flatMap((key) => {
          const candidate = typeof record[key] === 'string' ? record[key] as string : '';
          return candidate.trim() ? [candidate.trim()] : [];
        });
      });
    };
    const relationOwners = (row: any, metadata: Record<string, unknown>) => [...new Set([
      row.linked_source_id,
      row.origin_source_id,
      metadata.originSourceId,
    ].map((value) => String(value || '').trim()).filter((value) => ids.includes(value)))];
    for (const row of relationRows) {
      const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
      const canonicalTopicUri = typeof metadata.canonicalTopicUri === 'string'
        ? metadata.canonicalTopicUri.trim()
        : '';
      const promotionBatchId = typeof metadata.promotionBatchId === 'string'
        ? metadata.promotionBatchId.trim()
        : '';
      if (!canonicalTopicUri && !promotionBatchId) continue;
      const owners = relationOwners(row, metadata);
      if (!owners.length) continue;
      const sourceEvidence = [
        ...jsonEvidenceIds(parseJson<unknown[]>(row.evidence_json, [])),
        ...jsonEvidenceIds(parseJson<unknown[]>(row.source_evidence_json, [])),
        ...jsonEvidenceIds(parseJson<unknown[]>(row.source_provenance_json, [])),
      ];
      for (const sourceId of owners) {
        if (canonicalTopicUri) topicUrisBySource.get(sourceId)?.add(canonicalTopicUri);
        const snapshot = snapshots.get(sourceId);
        if (!snapshot) continue;
        addUnique(snapshot.relations, describeCanonicalNewsProjectionRelationRecord({
          localReference: String(row.id),
          sourceReference: String(row.source_object_id),
          targetReference: String(row.target_object_id),
          relationType: String(row.relation_type || ''),
          metadata,
          evidenceIds: sourceEvidence,
        }));
      }
    }
    const topicUris = [...new Set([...topicUrisBySource.values()].flatMap((values) => [...values]))];
    const objectClauses = [
      `json_extract(object.metadata_json, '$.originSourceId') IN (${placeholders})`,
      `objectSource.source_id IS NOT NULL`,
    ];
    const objectParams: unknown[] = [...ids];
    if (topicUris.length) {
      const topicPlaceholders = topicUris.map(() => '?').join(', ');
      objectClauses.push(`json_extract(object.metadata_json, '$.canonicalTopicUri') IN (${topicPlaceholders})`);
      objectParams.push(...topicUris);
    }
    const objectRows = this.db.prepare(`
      SELECT
        object.id,
        object.kind,
        object.subtype,
        object.display_label,
        object.metadata_json,
        objectSource.source_id AS linked_source_id,
        objectSource.local_reference
      FROM intel_world_memory_objects object
      LEFT JOIN intel_world_memory_object_sources objectSource
        ON objectSource.object_id = object.id
       AND objectSource.source_id IN (${placeholders})
      WHERE object.deleted_at IS NULL
        AND (${objectClauses.join(' OR ')})
    `).all(...ids, ...objectParams) as any[];
    for (const row of objectRows) {
      const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
      const upstreamId = typeof metadata.upstreamId === 'string' ? metadata.upstreamId.trim() : '';
      if (!upstreamId.startsWith('canonical-news-')) continue;
      const metadataSourceId = typeof metadata.originSourceId === 'string' ? metadata.originSourceId.trim() : '';
      const topicUri = typeof metadata.canonicalTopicUri === 'string' ? metadata.canonicalTopicUri.trim() : '';
      const owners = ids.filter((sourceId) => (
        sourceId === String(row.linked_source_id || '').trim()
        || sourceId === metadataSourceId
        || Boolean(topicUri && topicUrisBySource.get(sourceId)?.has(topicUri))
      ));
      for (const sourceId of owners) {
        const snapshot = snapshots.get(sourceId);
        if (!snapshot) continue;
        addUnique(snapshot.objects, describeCanonicalNewsProjectionObjectRecord({
          localReference: String(row.local_reference || row.id),
          kind: String(row.kind || ''),
          subtype: row.subtype == null ? null : String(row.subtype),
          displayLabel: String(row.display_label || ''),
          metadata,
        }));
      }
    }
    return snapshots;
  }

  /**
   * Build a read-only V5 correction/reprojection plan. This deliberately does
   * not share the mutating backfill path: historical correction needs a
   * reviewable diff before any compare-and-set writer is authorized.
   */
  previewCanonicalNewsV5Correction(input: {
    limit?: number;
    cursor?: string;
  } = {}): CanonicalNewsV5CorrectionPlan {
    const limit = Math.max(1, Math.min(Number(input.limit || 100), 500));
    const rawCursor = String(input.cursor || '').trim();
    const cursor = rawCursor ? decodeCanonicalNewsRevisionCursor(rawCursor) : null;
    if (rawCursor && !cursor) {
      throw Object.assign(new Error('Invalid Canonical News V5 correction cursor.'), { statusCode: 400 });
    }
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (cursor) {
      clauses.push('(revision.created_at > ? OR (revision.created_at = ? AND revision.id > ?))');
      params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const rows = this.db.prepare(`
      SELECT
        article.id AS article_id,
        article.identity_key,
        revision.id AS revision_id,
        revision.revision_number,
        revision.title,
        revision.summary,
        revision.publisher AS revision_publisher,
        revision.language,
        revision.metadata_json,
        revision.created_at,
        COALESCE((
          SELECT observation.provider
          FROM intel_news_observations observation
          WHERE observation.revision_id = revision.id
          ORDER BY observation.observed_at DESC, observation.id DESC
          LIMIT 1
        ), 'canonical-news-history') AS provider,
        projection.id AS projection_id,
        projection.status AS projection_status,
        projection.review_status AS projection_review_status,
        projection.reviewed_by AS projection_reviewed_by,
        projection.reviewed_at AS projection_reviewed_at,
        projection.world_memory_source_id AS projection_world_memory_source_id,
        projection.promotion_batch_id AS projection_promotion_batch_id
      FROM intel_news_article_revisions revision
      JOIN intel_news_articles article ON article.id = revision.article_id
      LEFT JOIN intel_news_memory_projections projection
        ON projection.revision_id = revision.id AND projection.projection_policy = 'candidate_only'
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY revision.created_at ASC, revision.id ASC
      LIMIT ?
    `).all(...params, limit + 1) as any[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const observationSourcesByRevision = new Map<string, Array<{ provider: string; producerId: string }>>();
    if (page.length) {
      const placeholders = page.map(() => '?').join(', ');
      const observations = this.db.prepare(`
        SELECT revision_id, provider, producer_id
        FROM intel_news_observations
        WHERE revision_id IN (${placeholders})
        ORDER BY revision_id ASC, observed_at ASC, id ASC
      `).all(...page.map((row) => String(row.revision_id))) as any[];
      for (const observation of observations) {
        const revisionId = String(observation.revision_id);
        const sources = observationSourcesByRevision.get(revisionId) || [];
        const source = { provider: String(observation.provider), producerId: String(observation.producer_id) };
        if (!sources.some((item) => item.provider === source.provider && item.producerId === source.producerId)) sources.push(source);
        observationSourcesByRevision.set(revisionId, sources);
      }
    }
    const projectionSourceIds = page
      .map((row) => String(row.projection_world_memory_source_id || '').trim())
      .filter(Boolean);
    const projectionSnapshots = this.canonicalNewsProjectionSnapshots(projectionSourceIds);
    const validProjectionStatuses = new Set<CanonicalNewsProjectionStatus>(['pending', 'projected', 'skipped', 'failed']);
    const validReviewStatuses = new Set<CanonicalNewsProjectionReviewStatus>(['pending', 'approved', 'rejected']);
    const records: CanonicalNewsV5CorrectionRecord[] = page.map((row) => {
      const metadata = parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {});
      const projection: CanonicalNewsV5CorrectionProjectionState = {
        id: row.projection_id ? String(row.projection_id) : null,
        projectionPolicy: row.projection_id ? 'candidate_only' : null,
        status: validProjectionStatuses.has(String(row.projection_status) as CanonicalNewsProjectionStatus)
          ? String(row.projection_status) as CanonicalNewsProjectionStatus
          : null,
        reviewStatus: validReviewStatuses.has(String(row.projection_review_status) as CanonicalNewsProjectionReviewStatus)
          ? String(row.projection_review_status) as CanonicalNewsProjectionReviewStatus
          : null,
        reviewedBy: row.projection_reviewed_by ? String(row.projection_reviewed_by) : null,
        reviewedAt: row.projection_reviewed_at ? String(row.projection_reviewed_at) : null,
        worldMemorySourceId: row.projection_world_memory_source_id ? String(row.projection_world_memory_source_id) : null,
        promotionBatchId: row.projection_promotion_batch_id ? String(row.projection_promotion_batch_id) : null,
      };
      return {
        articleId: String(row.article_id),
        articleIdentityKey: String(row.identity_key),
        revisionId: String(row.revision_id),
        revisionNumber: Number(row.revision_number || 1),
        title: String(row.title || ''),
        summary: String(row.summary || ''),
        publisher: String(row.revision_publisher || ''),
        publisherDisplayName: typeof metadata.publisherDisplayName === 'string' ? metadata.publisherDisplayName : null,
        publisherDomain: this.canonicalNewsPublisherDomain(
          (typeof metadata.sourceUrl === 'string' && metadata.sourceUrl) || null,
        ),
        publisherResolution: typeof metadata.publisherResolution === 'string' ? metadata.publisherResolution : null,
        language: String(row.language || 'und'),
        provider: String(row.provider || 'canonical-news-history'),
        observationSources: observationSourcesByRevision.get(String(row.revision_id)) || [],
        metadata,
        projection,
        projectionSnapshot: projection.worldMemorySourceId
          ? projectionSnapshots.get(projection.worldMemorySourceId) || {
            sourceId: projection.worldMemorySourceId,
            objects: [],
            relations: [],
          }
          : null,
      };
    });
    const last = page[page.length - 1];
    return createCanonicalNewsV5CorrectionPlan(records, {
      hasMore,
      nextCursor: hasMore && last
        ? encodeCanonicalNewsRevisionCursor({ createdAt: String(last.created_at), id: String(last.revision_id) })
        : null,
    });
  }

  reviewCanonicalNewsProjection(
    projectionId: string,
    input: CanonicalNewsProjectionReviewInput,
  ): CanonicalNewsProjectionReviewResult {
    const decision = input.decision;
    if (!isCanonicalNewsProjectionDecision(decision)) {
      throw Object.assign(new Error('Canonical News projection decision must be approve, reject, retry, or revoke.'), { statusCode: 400 });
    }
    const expectedRecovery = input.expectedRecovery;
    if (expectedRecovery !== undefined && (decision !== 'retry' || !expectedRecovery || typeof expectedRecovery !== 'object'
      || Array.isArray(expectedRecovery) || Object.keys(expectedRecovery).some(key => !['revisionId','updatedAt','reviewedBy'].includes(key))
      || typeof expectedRecovery.revisionId !== 'string' || !expectedRecovery.revisionId || expectedRecovery.revisionId.length > 240
      || typeof expectedRecovery.updatedAt !== 'string' || !expectedRecovery.updatedAt || expectedRecovery.updatedAt.length > 80
      || (expectedRecovery.reviewedBy !== null && (typeof expectedRecovery.reviewedBy !== 'string' || expectedRecovery.reviewedBy.length > 240)))) {
      throw Object.assign(new Error('Recovery requires a retry decision and an exact revision, update time, and prior reviewer.'), {statusCode:400});
    }
    const assertRecoveryCurrent = () => {
      if (expectedRecovery === undefined) return;
      const row = this.db.prepare('SELECT revision_id,updated_at,reviewed_by,status,review_status FROM intel_news_memory_projections WHERE id=?').get(projectionId) as any;
      if (!row || row.status !== 'failed' || row.review_status !== 'approved' || row.revision_id !== expectedRecovery.revisionId
        || row.updated_at !== expectedRecovery.updatedAt || row.reviewed_by !== expectedRecovery.reviewedBy) {
        throw Object.assign(new Error('Recovery cohort changed; inspect its current revision and review before retrying.'), {statusCode:409,recoveryConflict:true});
      }
    };
    assertRecoveryCurrent();
    const current = this.getCanonicalNewsProjectionDetail(projectionId);
    if (!current) throw Object.assign(new Error('Canonical News projection was not found.'), { statusCode: 404 });
    const receipt = current.item.projection;
    const deliverySnapshot = this.db.prepare('SELECT envelope_json FROM intel_news_projection_deliveries WHERE projection_id = ?').get(projectionId) as {envelope_json:string} | undefined;
    const pendingResume = receipt.status === 'pending' && receipt.reviewStatus === 'approved' && Boolean(deliverySnapshot);
    const deliveryMode = input.deliveryMode === 'automatic_policy'
      || ((decision === 'retry' || pendingResume) && receipt.reviewedBy === 'server-policy:canonical-news-auto-project-v1') ? 'automatic_policy' : 'operator_review';
    const identity = deliveryMode === 'automatic_policy'
      ? {
        actor: 'server-policy:canonical-news-auto-project-v1',
        operatorLabel: 'Automatic Global Feed delivery',
        surface: 'server-policy',
      }
      : resolveCanonicalNewsReviewIdentity({
        operatorLabel: input.operatorLabel,
        actor: input.actor,
      });
    const actor = identity.actor;
    const operatorLabel = identity.operatorLabel;
    const reason = normalizeCanonicalNewsText(input.reason).slice(0, 2_000);
    const reviewDetails = {
      operatorLabel,
      surface: identity.surface,
      deliveryMode,
      ...(deliveryMode === 'automatic_policy' ? { automaticPolicyId: 'canonical-news-auto-project-v1' } : {}),
    };
    if (decision === 'revoke') {
      const lastEvent = current.events[current.events.length - 1];
      const alreadyRevoked = receipt.status === 'skipped'
        && receipt.reviewStatus === 'rejected'
        && lastEvent?.eventType === 'rejected'
        && lastEvent.details.lifecycleAction === 'revoked';
      if (alreadyRevoked) {
        return {
          ...current,
          decision,
          replayed: true,
          worldMemorySourceId: receipt.worldMemorySourceId,
          ingressReceiptId: receipt.ingressReceiptId,
        };
      }
      if (receipt.status !== 'projected' || !receipt.worldMemorySourceId) {
        throw Object.assign(new Error('Only a projected Canonical News revision can be revoked.'), { statusCode: 409 });
      }
      if (!reason) {
        throw Object.assign(new Error('A revocation reason is required.'), { statusCode: 400 });
      }
      const sourceId = receipt.worldMemorySourceId;
      const at = nowIso();
      this.db.transaction(() => {
        const deleted = this.deleteWorldMemorySource(sourceId, {
          reason: `canonical_news_projection_revoked:${reason}`,
        });
        if (!deleted) throw Object.assign(new Error('Projected Unified Memory source was not found.'), { statusCode: 409 });
        this.db.prepare(`
          UPDATE intel_news_memory_projections
          SET status = 'skipped', review_status = 'rejected', reviewed_by = ?, operator_label = ?, review_reason = ?,
              reviewed_at = ?, error = NULL, updated_at = ?
          WHERE id = ?
        `).run(actor, operatorLabel, reason, at, at, projectionId);
        this.appendCanonicalNewsProjectionEvent({
          projectionId,
          eventType: 'rejected',
          actor,
          reason,
          details: { lifecycleAction: 'revoked', previousStatus: receipt.status, sourceId, ...reviewDetails },
        });
      })();
      return {
        ...this.getCanonicalNewsProjectionDetail(projectionId)!,
        decision,
        replayed: false,
        worldMemorySourceId: sourceId,
        ingressReceiptId: receipt.ingressReceiptId,
      };
    }

    if (decision === 'reject') {
      if (receipt.status === 'projected') {
        throw Object.assign(new Error('A projected Canonical News revision must use the revoke decision so its Unified Memory source is tombstoned.'), { statusCode: 409 });
      }
      if (receipt.status === 'skipped' && receipt.reviewStatus === 'rejected') {
        return {
          ...current,
          decision,
          replayed: true,
          worldMemorySourceId: receipt.worldMemorySourceId,
          ingressReceiptId: receipt.ingressReceiptId,
        };
      }
      if (!reason) {
        throw Object.assign(new Error('A rejection reason is required.'), { statusCode: 400 });
      }
      const at = nowIso();
      this.db.transaction(() => {
        this.db.prepare('DELETE FROM intel_news_projection_deliveries WHERE projection_id = ?').run(projectionId);
        // Ingress may have committed before projection bookkeeping crashed.
        // Rejection retires only the exact owned delivery, never a newer source.
        const frozen = deliverySnapshot ? parseJson<WorldMemoryIngressEnvelopeV2 | null>(deliverySnapshot.envelope_json,null) : null;
        const committed = frozen ? this.getWorldMemoryIngressReceipt(frozen.idempotencyKey) : null;
        let retiredSourceId: string | null = null;
        if (frozen && committed?.status === 'completed' && !['stale','revoked','superseded'].includes(committed.outcome)) {
          const source = this.getWorldMemorySourceById(frozen.packet.id!);
          if (source && !source.deletedAt) {
            const owned = source.metadata.worldMemoryDelivery as any, expected = frozen.delivery;
            if (!expected || owned?.contentRevision !== expected.contentRevision || owned?.policyRevision !== expected.policyRevision
              || owned?.generation !== expected.generation || owned?.producerId !== expected.producerId
              || source.metadata.canonicalProjectionId !== projectionId) {
              throw Object.assign(new Error('Committed evidence changed since this delivery. Review its lifecycle before rejecting.'), {statusCode:409});
            }
            this.deleteWorldMemorySource(source.id,{reason:`canonical_news_projection_rejected_after_commit:${reason}`});
            retiredSourceId = source.id;
          }
        }
        if (retiredSourceId) this.db.prepare('UPDATE intel_news_memory_projections SET world_memory_source_id=?, ingress_receipt_id=? WHERE id=?').run(retiredSourceId,committed!.id,projectionId);
        this.db.prepare(`
          UPDATE intel_news_memory_projections
          SET status = 'skipped', review_status = 'rejected', reviewed_by = ?, operator_label = ?, review_reason = ?,
              reviewed_at = ?, error = NULL, updated_at = ?
          WHERE id = ?
        `).run(actor, operatorLabel, reason, at, at, projectionId);
        this.appendCanonicalNewsProjectionEvent({
          projectionId,
          eventType: 'rejected',
          actor,
          reason,
          details: { previousStatus: receipt.status, ...(retiredSourceId ? {lifecycleAction:'rejected_after_commit',sourceId:retiredSourceId} : {}), ...reviewDetails },
        });
      })();
      const rejected = this.getCanonicalNewsProjectionDetail(projectionId)!;
      return {
        ...rejected,
        decision,
        replayed: false,
        worldMemorySourceId: rejected.item.projection.worldMemorySourceId,
        ingressReceiptId: rejected.item.projection.ingressReceiptId,
      };
    }

    if (receipt.status === 'projected' && receipt.worldMemorySourceId) {
      return {
        ...current,
        decision,
        replayed: true,
        worldMemorySourceId: receipt.worldMemorySourceId,
        ingressReceiptId: receipt.ingressReceiptId,
      };
    }
    if (receipt.reviewStatus === 'rejected' || receipt.status === 'skipped') {
      throw Object.assign(new Error('Rejected Canonical News projections must remain skipped.'), { statusCode: 409 });
    }
    if (decision === 'retry' && receipt.status !== 'failed' && !pendingResume) {
      throw Object.assign(new Error('Only failed Canonical News projections can be retried.'), { statusCode: 409 });
    }
    if (decision === 'approve' && receipt.status === 'failed') {
      throw Object.assign(new Error('Failed Canonical News projections require an explicit retry decision.'), { statusCode: 409 });
    }

    const detail = current.item;
    const revision = detail.revision;
    const packetText = [revision.title, revision.summary, revision.content]
      .map((value) => normalizeCanonicalNewsText(value))
      .filter(Boolean)
      .join('\n\n');
    if (!packetText) throw Object.assign(new Error('Canonical News revision has no projectable content.'), { statusCode: 409 });
    const observations = (this.db.prepare(`
      SELECT id, provider, producer_id, external_id, raw_url, normalized_url, observed_at, metadata_json
      FROM intel_news_observations
      WHERE revision_id = ?
      ORDER BY observed_at ASC
      LIMIT 100
    `).all(revision.id) as any[]).map((row) => ({
      id: row.id,
      provider: row.provider,
      producerId: row.producer_id,
      externalId: row.external_id || null,
      rawUrl: row.raw_url || null,
      normalizedUrl: row.normalized_url || null,
      observedAt: row.observed_at,
      metadata: parseJson<Record<string, unknown>>(coldJson(this.db).text(row.metadata_json), {}),
    }));
    const articleTopics = canonicalNewsArticleTopics(
      [revision.metadata.articleTopics, ...observations.map((observation) => observation.metadata.articleTopics)],
      { title: revision.title, snippet: revision.summary },
    );
    const at = nowIso();
    let completion: { sourceId: string; ingressReceiptId: string; replayed: boolean };
    try {
      const automaticPolicy = deliveryMode === 'automatic_policy';
      let envelope: WorldMemoryIngressEnvelopeV2 = {
        schemaVersion: 2,
        idempotencyKey: `${automaticPolicy ? 'canonical-news-automatic' : 'canonical-news-reviewed'}:${projectionId}:${revision.contentHash}`,
        producerId: automaticPolicy ? 'canonical-news-automatic' : 'canonical-news-reviewed',
        originClass: automaticPolicy ? 'raw_observation' : 'operator_assertion',
        requestedProjectionPolicy: 'observations_only',
        packet: {
          id: `wm_news_${sha256(revision.id).slice(0, 24)}`,
          title: revision.title,
          sourceApp: 'global-feed',
          sourceKind: 'feed_item',
          scopeKey: detail.storyId ? `canonical-news-story:${detail.storyId}` : `canonical-news-article:${detail.articleId}`,
          sensitivity: 'public',
          text: packetText,
          tags: articleTopicKnowledgeSlugs(articleTopics),
          labels: ['canonical-news', automaticPolicy ? 'automatic-policy-approved' : 'operator-reviewed', `revision-${revision.revisionNumber}`],
          metadata: {
            canonicalObservationIds: observations.map((observation) => observation.id),
            canonicalArticleId: detail.articleId,
            canonicalArticleIdentityKey: detail.identityKey,
            canonicalRevisionId: revision.id,
            canonicalRevisionNumber: revision.revisionNumber,
            canonicalStoryId: detail.storyId || null,
            canonicalStoryKey: detail.storyKey || null,
            canonicalStoryLabel: detail.storyLabel || null,
            canonicalProjectionId: projectionId,
            canonicalProjectionPolicy: receipt.projectionPolicy,
            normalizedUrl: detail.normalizedUrl || null,
            publisher: revision.publisher,
            publisherDisplayName: detail.publisherDisplayName || null,
            publishedAt: revision.publishedAt || null,
            imageUrl: revision.imageUrl || null,
            language: revision.language,
            contentHash: revision.contentHash,
            // Who reported it and when; each observation's own row (canonicalObservationIds) keeps its full metadata.
            observations: observations.map((observation) => ({ ...observation, metadata: observation.metadata.category === undefined ? {} : { category: observation.metadata.category } })),
            dependencyGroupKey: `canonical-article:${detail.articleId}`,
            reviewedBy: actor,
            operatorLabel,
            reviewReason: reason,
            reviewedAt: at,
            operatorReviewed: !automaticPolicy,
            approvalMode: deliveryMode,
            automaticPolicyId: automaticPolicy ? 'canonical-news-auto-project-v1' : null,
            articleTopics,
            sourceRevisionId: revision.id,
            classifierVersion: ARTICLE_TOPIC_VERSION,
            sourceBiasRating: detail.biasRating || observations.find((observation) => observation.metadata.biasRating)?.metadata.biasRating || revision.metadata.biasRating || null,
            sourceFactualityRating: detail.factualityRating || observations.find((observation) => observation.metadata.factualityRating)?.metadata.factualityRating || revision.metadata.factualityRating || null,
            sourceRatingBasis: detail.sourceRatingBasis || observations.find((observation) => observation.metadata.sourceRatingBasis)?.metadata.sourceRatingBasis || revision.metadata.sourceRatingBasis || null,
            sourceRatingStatus: detail.sourceRatingStatus || null,
            sourceRatingScope: 'source',
          },
          policy: {
            scope: automaticPolicy ? 'canonical-news-automatic' : 'canonical-news-reviewed',
            sensitivity: 'public',
            retention: '1_year',
            allowedApplications: ['global-feed', 'neural-map', 'intel-search'],
            exportPolicy: 'allowed',
            modelProcessing: 'allowed',
            piiClassification: 'unknown',
          },
        },
      };
      // A text revision is not the whole delivery: review/observation metadata
      // can change after a failed attempt. Bind the key to the exact semantic
      // envelope; never relax the ingress ledger's collision checks or delete
      // old receipts. The fixed source id still prevents duplicate sources.
      const delivery = createWorldMemoryDeliveryIdentity(envelope.packet, {
        producerId: envelope.producerId, originClass: envelope.originClass,
        projectionPolicy: 'observations_only',
      });
      envelope.idempotencyKey = `${envelope.producerId}:${projectionId}:${delivery.contentRevision}`;
      envelope.delivery = delivery;
      const frozen = deliverySnapshot;
      if (frozen) {
        const stored = parseJson<WorldMemoryIngressEnvelopeV2 | null>(frozen.envelope_json, null);
        if (!stored || stored.schemaVersion !== 2 || stored.packet?.id !== envelope.packet.id
          || stored.packet.metadata?.canonicalRevisionId !== revision.id || stored.producerId !== envelope.producerId) {
          throw Object.assign(new Error('Projection delivery snapshot does not match the approved revision/authority.'), {statusCode:409});
        }
        envelope = stored;
      }
      this.db.transaction(() => {
        // Recheck under the same transaction as the pending/snapshot write.
        // A stale recovery must leave status, snapshots and events untouched.
        assertRecoveryCurrent();
        this.db.prepare('INSERT OR IGNORE INTO intel_news_projection_deliveries VALUES (?, ?, ?)').run(projectionId,stringify(envelope),at);
        const legacyReceipt = this.getWorldMemoryIngressReceipt(`${envelope.producerId}:${projectionId}:${revision.contentHash}`);
        this.db.prepare(`
          UPDATE intel_news_memory_projections
          SET status = 'pending', review_status = 'approved', reviewed_by = ?, operator_label = ?, review_reason = ?, reviewed_at = ?,
              attempt_count = attempt_count + 1, last_attempt_at = ?, error = NULL, updated_at = ? WHERE id = ?
        `).run(actor, operatorLabel, reason, at, at, at, projectionId);
        this.appendCanonicalNewsProjectionEvent({projectionId,eventType:decision==='retry'?'retry_requested':'approved',actor,reason,
          details:{previousStatus:receipt.status,revisionId:revision.id,...reviewDetails}});
        this.appendCanonicalNewsProjectionEvent({projectionId,eventType:'projection_started',actor,reason,
          details:{revisionId:revision.id,deliveryKey:envelope.delivery?.deliveryKey,
            ...(legacyReceipt ? {previousIngressReceiptId:legacyReceipt.id} : {}),...reviewDetails}});
      })();
      const held = this.completedCanonicalNewsDelivery({ sourceId: String(envelope.packet.id), revisionId: revision.id, projectionId, contentHash: revision.contentHash, producerId: envelope.producerId });
      const ingress: Pick<WorldMemoryIngressResponseV2, 'receipt' | 'outcome' | 'replayed' | 'result'> = held ? { receipt: held, replayed: true } : this.ingestWorldMemoryEnvelopeV2(envelope, { clientSubmission: false });
      if (ingress.receipt.status !== 'completed' || ['revoked','superseded','stale'].includes(ingress.outcome || '')) {
        throw Object.assign(new Error('Canonical News delivery is not a completed live source; review lifecycle before retrying.'), { statusCode: 409 });
      }
      const sourceId = ingress.receipt.sourceIds[0] || ingress.result?.source.id;
      if (!sourceId) throw new Error('Reviewed Canonical News ingress completed without a source id.');
      const completedAt = nowIso();
      this.db.transaction(() => {
        this.db.prepare(`
          UPDATE intel_news_memory_projections
          SET status = 'projected', world_memory_source_id = ?, ingress_receipt_id = ?, error = NULL, updated_at = ?
          WHERE id = ?
        `).run(sourceId, ingress.receipt.id, completedAt, projectionId);
        this.appendCanonicalNewsProjectionEvent({
          projectionId,
          eventType: 'projected',
          actor,
          reason,
          details: { sourceId, ingressReceiptId: ingress.receipt.id, replayed: ingress.replayed, ...reviewDetails },
        });
        this.db.prepare('DELETE FROM intel_news_projection_deliveries WHERE projection_id = ?').run(projectionId);
      })();
      completion = {sourceId,ingressReceiptId:ingress.receipt.id,replayed:ingress.replayed};
    } catch (error) {
      if ((error as { recoveryConflict?: boolean })?.recoveryConflict) throw error;
      const message = normalizeCanonicalNewsText(error instanceof Error ? error.message : error).slice(0, 2_000)
        || 'Canonical News projection failed.';
      const failedAt = nowIso();
      this.db.transaction(() => {
        this.db.prepare(`
          UPDATE intel_news_memory_projections
          SET status = 'failed', error = ?, updated_at = ?
          WHERE id = ?
        `).run(message, failedAt, projectionId);
        this.appendCanonicalNewsProjectionEvent({
          projectionId,
          eventType: 'failed',
          actor,
          reason,
          details: { error: message, ...reviewDetails },
        });
      })();
      throw error;
    }
    // Response hydration is not part of delivery bookkeeping. Its failure must
    // never turn a committed projection back into a failed delivery.
    return {
      ...this.getCanonicalNewsProjectionDetail(projectionId)!,
      decision,
      replayed: completion.replayed,
      worldMemorySourceId: completion.sourceId,
      ingressReceiptId: completion.ingressReceiptId,
    };
  }

  /** The completed delivery of exactly this revision, when Memory already holds it live but the projection's own record of
   * it was lost (223 articles after the 26 Nov 2026 restore: each was live under its one source id, with the same
   * projection, revision and text, and every retry carried a new review time, so the ledger refused it as a reused
   * revision number). The earlier receipt is the delivery. A withdrawn source, another text, projection or producer is
   * not this delivery, and goes through the ledger as before. */
  private completedCanonicalNewsDelivery(input: { sourceId: string; revisionId: string; projectionId: string; contentHash: string; producerId: string }): WorldMemoryIngressReceipt | null {
    const source = this.db.prepare(`SELECT s.metadata_json, l.content_revision FROM intel_world_memory_sources s
      JOIN intel_world_memory_source_lifecycle l ON l.source_id = s.id
      WHERE s.id = ? AND s.deleted_at IS NULL AND l.state = 'live'`).get(input.sourceId) as { metadata_json?: string; content_revision?: string } | undefined;
    if (!source?.content_revision) return null;
    const metadata = parseJson<Record<string, unknown>>(source.metadata_json, {});
    if (metadata.canonicalRevisionId !== input.revisionId || metadata.canonicalProjectionId !== input.projectionId || metadata.contentHash !== input.contentHash) return null;
    // The live content's own delivery, by its key: the receipts have no index on the source.
    const row = this.db.prepare(`SELECT * FROM intel_world_memory_ingress_receipts
      WHERE idempotency_key = ? AND source_id = ? AND status = 'completed' AND COALESCE(outcome, '') NOT IN ('revoked', 'superseded', 'stale')`)
      .get(`${input.producerId}:${input.projectionId}:${source.content_revision}`, input.sourceId);
    return row ? this.worldMemoryIngressReceiptFromRow(row) : null;
  }

  promoteCanonicalNewsProjection(
    projectionId: string,
    input: { actor?: string; operatorLabel?: string; reason?: string } = {},
  ): CanonicalNewsPromotionResult {
    const identity = resolveCanonicalNewsReviewIdentity({
      operatorLabel: input.operatorLabel,
      actor: input.actor,
    });
    const current = this.getCanonicalNewsProjectionDetail(projectionId);
    if (!current) throw Object.assign(new Error('Canonical News projection was not found.'), { statusCode: 404 });
    const receipt = current.item.projection;
    if (receipt.status !== 'projected' || !receipt.worldMemorySourceId) {
      throw Object.assign(new Error('Only an approved, projected Canonical News revision can be promoted to Neural Map.'), { statusCode: 409 });
    }
    if (receipt.promotionBatchId) {
      const existing = this.db.prepare(`SELECT ${STAGING_RESULT_COLUMNS} FROM intel_world_memory_staging_batches WHERE id = ?`)
        .get(receipt.promotionBatchId) as StagingBatchRow | undefined;
      const stored = parseJson<WorldMemoryPromotionBatchResult>(stagingBatchResult(this.db, existing), {
        replayed: true,
        batchId: receipt.promotionBatchId,
        graphRevision: 0,
        objects: [],
        relations: [],
        relationCandidates: [],
      });
      return {
        ...current,
        replayed: true,
        promotionBatchId: receipt.promotionBatchId,
        objectCount: Array.isArray(stored.objects) ? stored.objects.length : 0,
        relationCount: Array.isArray(stored.relations) ? stored.relations.length : 0,
        actorProjection: this.projectCanonicalNewsActors(projectionId),
      };
    }
    const revision = current.item.revision;
    const approvalEvent = [...current.events].reverse().find((event) => (
      (event.eventType === 'approved' || event.eventType === 'retry_requested')
      && (event.details.deliveryMode === 'automatic_policy' || event.details.deliveryMode === 'operator_review')
    ));
    const approvalMode = approvalEvent?.details.deliveryMode === 'automatic_policy'
      ? 'automatic_policy'
      : 'operator_review';
    const articleTopics = canonicalNewsArticleTopics(
      [revision.metadata.articleTopics],
      { title: revision.title, snippet: revision.summary },
    );
    const originSourceId = receipt.worldMemorySourceId;
    const blueprint = buildCanonicalNewsProjectionBlueprint({
      projectionId,
      articleId: current.item.articleId,
      revisionId: revision.id,
      revisionNumber: revision.revisionNumber,
      title: revision.title,
      summary: revision.summary,
      publisher: revision.publisher,
      publisherDisplayName: current.item.publisherDisplayName,
      publisherDomain: current.item.publisherDomain,
      publisherResolution: current.item.publisherResolution,
      worldMemorySourceId: originSourceId,
      articleTopics,
      approvalMode,
      sourceKind: String(current.item.sourceId || '').startsWith('web-discovery-') ? 'web-page' : 'article',
    });
    // F-095: every revision promotes into the article's one Memory record.
    // A withdrawn record is not revived by a later receipt, and an older
    // revision arriving late adds history without moving the head backwards.
    const articleRecord = this.resolveWorldMemoryObjectIdentity({ canonicalKey: canonicalNewsArticleObjectKey(current.item.articleId) })?.row;
    if (articleRecord && (articleRecord.deleted_at || articleRecord.review_status === 'rejected' || (articleRecord.quarantine_status || 'clear') !== 'clear')) {
      // Mirrors revoke: the receipt's source is tombstoned (restorable) so its text is
      // not retrievable either, and the projection leaves the automatic retry set.
      const at = nowIso(), actor = 'server-policy:article-record-withdrawal', withdrawal = 'The article record was withdrawn from Unified Memory.';
      this.db.transaction(() => {
        this.deleteWorldMemorySource(originSourceId, { reason: 'canonical_news_article_record_withdrawn' });
        this.db.prepare(`UPDATE intel_news_memory_projections SET status = 'skipped', review_status = 'rejected', reviewed_by = ?, review_reason = ?, reviewed_at = ?, error = NULL, updated_at = ? WHERE id = ?`)
          .run(actor, withdrawal, at, at, projectionId);
        this.appendCanonicalNewsProjectionEvent({ projectionId, eventType: 'rejected', actor, reason: withdrawal,
          details: { lifecycleAction: 'article_record_withdrawn', articleRecordId: String(articleRecord.id), sourceId: originSourceId } });
      })();
      throw Object.assign(new Error('This article was withdrawn from Unified Memory; a new receipt does not restore it.'), { statusCode: 409 });
    }
    const head = articleRecord ? parseJson<Record<string, unknown>>(articleRecord.metadata_json, {}) : {};
    if (articleRecord && Number(head.canonicalRevisionNumber || 0) > revision.revisionNumber) {
      const article = blueprint.objects[0].object;
      blueprint.objects[0] = { ...blueprint.objects[0], object: { ...article, displayLabel: String(articleRecord.display_label), description: undefined,
        metadata: { ...article.metadata, canonicalRevisionId: head.canonicalRevisionId, canonicalRevisionNumber: head.canonicalRevisionNumber, canonicalProjectionId: head.canonicalProjectionId, originSourceId: head.originSourceId } } };
    }
    const reason = normalizeCanonicalNewsText(input.reason).slice(0, 2_000)
      || (approvalMode === 'automatic_policy'
        ? 'Promote policy-admitted news evidence into Neural Map objects.'
        : 'Promote reviewed news evidence into Neural Map objects.');
    const promotionProducerId = approvalMode === 'automatic_policy'
      ? 'canonical-news-auto-promote'
      : 'canonical-news-promote';
    // Provenance stays in object/relation metadata. Linking the promotion batch
    // to the evidence source would hide or tombstone Neural Map objects on revoke.
    const batch = this.commitWorldMemoryPromotionBatch({
      idempotencyKey: `${promotionProducerId}:${projectionId}:${revision.contentHash}`.slice(0, 180),
      producerId: promotionProducerId,
      objects: blueprint.objects,
      relations: blueprint.relations,
    }, { clientSubmission: false });
    const alreadyPromoted = current.events.some((event) => event.eventType === 'promoted');
    if (!receipt.promotionBatchId) {
      const at = nowIso();
      this.db.transaction(() => {
        this.db.prepare(`
          UPDATE intel_news_memory_projections
          SET promotion_batch_id = ?, promoted_at = ?, promoted_by = ?, updated_at = ?
          WHERE id = ?
        `).run(batch.batchId, at, identity.actor, at, projectionId);
        if (!alreadyPromoted) {
          this.appendCanonicalNewsProjectionEvent({
            projectionId,
            eventType: 'promoted',
            actor: identity.actor,
            reason,
            details: {
              promotionBatchId: batch.batchId,
              objectCount: batch.objects.length,
              relationCount: batch.relations.length,
              operatorLabel: identity.operatorLabel,
              surface: identity.surface,
            },
          });
        }
      })();
    }
    const detail = this.getCanonicalNewsProjectionDetail(projectionId)!;
    return {
      ...detail,
      replayed: batch.replayed,
      promotionBatchId: batch.batchId,
      objectCount: batch.objects.length,
      relationCount: batch.relations.length,
      actorProjection: this.projectCanonicalNewsActors(projectionId),
    };
  }

  createCanonicalNewsMentionPerson(projectionId:string,input:{mentionKey:string;reason:string;approveFullName?:boolean}){return createNewsMentionPerson(this.db,this,projectionId,input);}
  projectCanonicalNewsActors(projectionId:string,options:{dryRun?:boolean;retryReview?:boolean}={}){return projectNewsActors(this.db,this,projectionId,options);}
  repairCanonicalNewsActors(input:{dryRun?:boolean;limit?:number;cursor?:string;signal?:AbortSignal}={}){return repairNewsActorBatch(this.db,this,input);}
  listCanonicalNewsActorTargets(projectionId:string,query:string){return listNewsActorTargets(this.db,this,projectionId,query);}
  listCanonicalNewsActorReview(input:{limit?:number;cursor?:string;includeResolved?:boolean;query?:string}={}){return readNewsActorReview(this.db,this,input);}
  reviewCanonicalNewsActorMention(projectionId:string,input:{mentionKey:string;objectId?:string;decision:'resolve'|'reject';reason:string}){return reviewNewsActorMention(this.db,this,projectionId,input);}
  retireNewsActorRoleContribution(relationId:string,sourceId:string){
    const contribution=this.db.prepare(`SELECT provenance_json FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?`).get(relationId,sourceId) as {provenance_json:string}|undefined;
    if(!contribution||parseJson<Record<string,unknown>>(contribution.provenance_json,{}).relationContext!=='actor_role')return;
    const at=nowIso();
    this.db.prepare('DELETE FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?').run(relationId,sourceId);
    this.db.prepare("UPDATE intel_world_memory_confidence_contributions SET is_active=0,updated_at=? WHERE target_type='relation' AND target_id=? AND source_id=?").run(at,relationId,sourceId);
    if(!this.refreshWorldMemoryRelationEvidence(relationId))this.db.prepare("UPDATE intel_world_memory_relations SET deleted_at=?,deleted_reason='actor_mention_review_corrected',updated_at=?,revision=revision+1 WHERE id=? AND deleted_at IS NULL").run(at,at,relationId);
  }

  retireNewsActorContribution(input:{relationId:string;objectId:string;sourceId:string;reason:string;keepObjectSource?:boolean}){
    const row=this.db.prepare('SELECT * FROM intel_world_memory_relations WHERE id=?').get(input.relationId) as any;
    if(!row)return;
    const relation={metadata:parseJson<Record<string,unknown>>(row.metadata_json,{}),originSourceId:row.origin_source_id,targetObjectId:row.target_object_id};
    if(!relation||relation.metadata?.relationContext!=='actor_mention'||relation.originSourceId!==input.sourceId||relation.targetObjectId!==input.objectId)throw Object.assign(new Error('Only this source actor contribution can be retired.'),{statusCode:409});
    if(row.deleted_at)return;
    const at=nowIso();
    this.db.prepare('DELETE FROM intel_world_memory_relation_sources WHERE relation_id=? AND source_id=?').run(input.relationId,input.sourceId);
    this.db.prepare("UPDATE intel_world_memory_confidence_contributions SET is_active=0,updated_at=? WHERE target_type='relation' AND target_id=? AND source_id=?").run(at,input.relationId,input.sourceId);
    if(!this.refreshWorldMemoryRelationEvidence(input.relationId))this.db.prepare('UPDATE intel_world_memory_relations SET deleted_at=?,deleted_reason=?,updated_at=?,revision=revision+1 WHERE id=?').run(at,input.reason,at,input.relationId);
    if(input.keepObjectSource)return;
    this.db.prepare("DELETE FROM intel_world_memory_object_sources WHERE object_id=? AND source_id=? AND role='actor_mentioned_by'").run(input.objectId,input.sourceId);
    this.db.prepare("UPDATE intel_world_memory_confidence_contributions SET is_active=0,updated_at=? WHERE target_type='object' AND target_id=? AND source_id=? AND evidence_hash=?").run(at,input.objectId,input.sourceId,'object-upsert:'+input.sourceId+':actor_mentioned_by');
    this.recalculateWorldMemoryConfidence('object',input.objectId);
    this.db.prepare('UPDATE intel_world_memory_objects SET updated_at=?,revision=revision+1 WHERE id=?').run(at,input.objectId);
  }


  private worldMemoryStatusCache?: { identity: string; value: WorldMemoryStatus };

  getWorldMemoryStatus(): WorldMemoryStatus {
    // total_changes invalidates on every write on this connection (including
    // legacy graph/source changes); data_version catches other connections.
    // Read the identity and counts in the same snapshot. No TTL-stale counts.
    return this.db.transaction(() => {
    const identity = this.graphReadStamp();
    if (this.worldMemoryStatusCache?.identity === identity) {
      return { ...this.worldMemoryStatusCache.value, vector: this.worldMemoryVectorStatus };
    }
    const counts = (table: string) => Number((this.db.prepare(`SELECT COUNT(*) AS value FROM ${table}`).get() as any)?.value || 0);
    const scalar = (sql: string) => Number((this.db.prepare(sql).get() as any)?.value || 0);
    const graphTotals = sourceGraphTotals(this.db);
    const value: WorldMemoryStatus = {
      enabled: true,
      storageRoot: this.worldMemoryRoot,
      encryptionState: this.worldMemoryKey ? 'encrypted' : 'plaintext',
      keySource: this.worldMemoryKeySource,
      vector: this.worldMemoryVectorStatus,
      sourceCount: scalar('SELECT COUNT(*) AS value FROM intel_world_memory_sources WHERE deleted_at IS NULL'),
      deletedSourceCount: scalar('SELECT COUNT(*) AS value FROM intel_world_memory_sources WHERE deleted_at IS NOT NULL'),
      datasetCount: scalar('SELECT COUNT(*) AS value FROM intel_world_memory_datasets WHERE deleted_at IS NULL'),
      chunkCount: counts('intel_world_memory_chunks'),
      nodeCount: graphTotals.nodes,
      edgeCount: graphTotals.edges,
      objectCount: scalar(`SELECT COUNT(*) AS value FROM intel_world_memory_objects o INDEXED BY idx_world_memory_objects_live_updated WHERE o.deleted_at IS NULL AND (
        NOT EXISTS (SELECT 1 FROM intel_world_memory_object_sources any_os WHERE any_os.object_id = o.id)
        OR EXISTS (SELECT 1 FROM intel_world_memory_object_sources live_os JOIN intel_world_memory_sources live_source ON live_source.id = live_os.source_id WHERE live_os.object_id = o.id AND live_source.deleted_at IS NULL)
      )`),
      relationCount: scalar('SELECT COUNT(*) AS value FROM intel_world_memory_relations WHERE deleted_at IS NULL'),
      graphRevision: this.getWorldMemoryGraphRevision(),
    };
    this.worldMemoryStatusCache = { identity, value };
    return { ...value };
    })();
  }

  exportWorldMemoryBundle(input: { includeText?: boolean; projectId?: string | null; sourceApp?: string | null; datasetId?: string | null; sourceId?: string | null; includeDeleted?: boolean; since?: string | null } = {}): WorldMemoryBundle {
    const clauses: string[] = ["sensitivity<>'restricted'","COALESCE(json_extract(metadata_json,'$.policyEnvelope.exportPolicy'),'allowed')<>'prohibited'"];
    const params: unknown[] = [];
    if (!input.includeDeleted) clauses.push('deleted_at IS NULL');
    if (input.since) { clauses.push('updated_at >= ?'); params.push(input.since); }
    if (input.sourceId) { clauses.push('id = ?'); params.push(input.sourceId); }
    if (input.projectId) { clauses.push('(project_id = ? OR project_id IS NULL)'); params.push(input.projectId); }
    if (input.sourceApp) { clauses.push('source_app = ?'); params.push(input.sourceApp); }
    if (input.datasetId) { clauses.push('dataset_id = ?'); params.push(input.datasetId); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const sources = (this.db.prepare(`SELECT * FROM intel_world_memory_sources ${where} ORDER BY updated_at DESC LIMIT 10000`).all(...params) as any[]).map((row) => this.worldSourceFromRow(row));
    const sourceIds = sources.map((source) => source.id);
    const sourceWhere = sourceIds.length ? `WHERE source_id IN (${sourceIds.map(() => '?').join(',')})` : 'WHERE 1 = 0';
    const datasetIds = Array.from(new Set(sources.map((source) => source.datasetId).filter(Boolean))) as string[];
    const datasetWhere = datasetIds.length ? `WHERE id IN (${datasetIds.map(() => '?').join(',')})` : 'WHERE 1 = 0';
    // Per-source graphs in the former order: source id, then weight (highest first).
    const graphs = readSourceGraphs(this.db, sourceIds);
    const graphIds = [...graphs.keys()].sort(byText);
    const nodes = graphIds.flatMap((id) => [...graphs.get(id)!.nodes].sort((a, b) => b.weight - a.weight))
      .map((row) => this.worldNodeFromRow(row))
      .filter((node) => isRenderableWorldMemoryNode(node, { includeInfrastructure: true }))
      .map((node) => this.worldNodeForGraphProjection(node));
    const nodeKeys = new Set(nodes.map((node) => node.nodeKey));
    const edges = graphIds.flatMap((id) => [...graphs.get(id)!.edges].sort((a, b) => b.weight - a.weight))
      .map((row) => this.worldEdgeFromRow(row))
      .filter((edge) => nodeKeys.has(edge.sourceNodeKey) && nodeKeys.has(edge.targetNodeKey));
    return {
      version: 1,
      exportedAt: nowIso(),
      datasets: (this.db.prepare(`SELECT * FROM intel_world_memory_datasets ${datasetWhere} ORDER BY updated_at DESC`).all(...datasetIds) as any[]).map((row) => this.worldDatasetFromRow(row)),
      sources,
      chunks: (this.db.prepare(`SELECT * FROM intel_world_memory_chunks ${sourceWhere} ORDER BY source_id, chunk_index`).all(...sourceIds) as any[]).map((row) => this.worldChunkFromRow(row, Boolean(input.includeText))),
      nodes,
      edges,
    };
  }

  importWorldMemoryBundle(bundle: Partial<WorldMemoryBundle>, input: { replace?: boolean; defaultDatasetId?: string | null } = {}) {
    if (!bundle || bundle.version !== 1 || !Array.isArray(bundle.sources)) {
      throw Object.assign(new Error('World memory bundle v1 is required.'), { statusCode: 400 });
    }
    const chunksBySource = new Map<string, Array<WorldMemoryBundle['chunks'][number]>>();
    (bundle.chunks || []).forEach((chunk) => {
      const sourceId = String(chunk.sourceId || '');
      if (!sourceId) return;
      if (!chunksBySource.has(sourceId)) chunksBySource.set(sourceId, []);
      chunksBySource.get(sourceId)!.push(chunk);
    });
    let datasets = 0;
    let sources = 0;
    this.db.transaction(() => {
      if (input.replace) {
        const rows = this.db.prepare('SELECT id FROM intel_world_memory_sources').all() as any[];
        rows.forEach((row) => this.deleteWorldMemorySource(String(row.id), { hard: true, reason: 'world_memory_bundle_replace' }));
      }
      (bundle.datasets || []).forEach((dataset) => {
        this.upsertWorldMemoryDataset(dataset);
        datasets += 1;
      });
      for (const source of bundle.sources || []) {
        const existing = this.db.prepare('SELECT updated_at, content_hash FROM intel_world_memory_sources WHERE id = ? AND deleted_at IS NULL').get(source.id) as { updated_at?: string; content_hash?: string } | undefined;
        if (existing && !input.replace) {
          const localAt = Date.parse(String(existing.updated_at || '')) || 0;
          const incomingAt = Date.parse(String(source.updatedAt || source.createdAt || '')) || 0;
          if (localAt > incomingAt) continue;
        }
        const sourceChunks = chunksBySource.get(source.id) || [];
        const ingestableChunks = sourceChunks
          .sort((left, right) => Number(left.chunkIndex || 0) - Number(right.chunkIndex || 0))
          .map((chunk) => ({
            id: chunk.id,
            title: chunk.title || undefined,
            text: String(chunk.text || chunk.preview || ''),
            metadata: {
              ...(chunk.metadata || {}),
              importedChunkId: chunk.id,
              importedContentHash: chunk.contentHash,
            },
          }))
          .filter((chunk) => chunk.text.trim());
        const text = ingestableChunks.length ? undefined : [
          `Imported source: ${source.title}`,
          source.metadata ? normalizeWorldMemoryText(source.metadata) : '',
        ].filter(Boolean).join('\n\n');
        this.ingestWorldMemoryPacket({
          id: source.id,
          title: source.title,
          sourceApp: source.sourceApp,
          sourceKind: source.sourceKind,
          scopeKey: source.scopeKey,
          projectId: source.projectId,
          datasetId: source.datasetId || input.defaultDatasetId || null,
          sensitivity: source.sensitivity,
          policy: source.metadata?.policyEnvelope as WorldMemoryIngestRequest['policy'],
          tags: source.tags,
          labels: source.labels,
          metadata: {
            ...source.metadata,
            importedAt: nowIso(),
            importedContentHash: source.contentHash,
          },
          chunks: ingestableChunks.length ? ingestableChunks : undefined,
          text,
          createdAt: source.createdAt,
        });
        sources += 1;
      }
    })();
    return { datasets, sources };
  }

  prepareWorldMemoryStorage(): WorldMemoryStoragePreparation {
    const preparedAt = nowIso();
    const dirs = {
      inboxDir: path.join(this.worldMemoryRoot, 'ingest', 'inbox'),
      processedDir: path.join(this.worldMemoryRoot, 'ingest', 'processed'),
      rawDir: path.join(this.worldMemoryRoot, 'raw'),
      wikiDir: path.join(this.worldMemoryRoot, 'wiki'),
      promptsDir: path.join(this.worldMemoryRoot, 'prompts'),
      exportsDir: path.join(this.worldMemoryRoot, 'exports'),
      bundlesDir: path.join(this.worldMemoryRoot, 'bundles'),
      manifestsDir: path.join(this.worldMemoryRoot, 'manifests'),
    };
    Object.values(dirs).forEach((dir) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 }));
    const manifestPath = path.join(dirs.manifestsDir, 'WORLD_MODEL_MANIFEST.json');
    const readmePath = path.join(this.worldMemoryRoot, 'README_WORLD_MEMORY.md');
    const archivistPromptPath = path.join(dirs.promptsDir, 'ARCHIVIST_AGENT_PROMPT.md');
    const manifest = {
      name: 'God’s Eye ALCO V4 World Memory Receiver',
      version: 1,
      preparedAt,
      storageRoot: this.worldMemoryRoot,
      schema: {
        bundle: 'WorldMemoryBundle v1',
        sourceKinds: ['manual_packet', 'app_data', 'blackboard', 'intel_run', 'notepad', 'file_import', 'browser_capture', 'feed_item', 'flash_wire', 'market_context', 'legacy_agent_memory', 'entity_record', 'dataset_import', 'session_event', 'world_model_seed'],
        retrieval: 'encrypted chunks and graph records; canonical meaning search uses a separate versioned index',
        vault: 'raw/ holds human-readable source drops; wiki/ holds topic-atomic markdown summaries; prompts/ holds the archivist tool contract.',
      },
      directories: dirs,
      wikiVault: {
        raw: 'Drop readable raw notes, investigation packets, exports, and datasets here when you want a file-system vault in addition to database indexing.',
        wiki: 'Topic-atomic markdown pages with [[wikilinks]] can be generated or imported here; the app database remains authoritative for recall.',
        prompts: 'Prompt/tool contracts for future supervised archivist workers.',
      },
      safety: {
        secrets: 'Do not place credentials, browser cookies, auth headers, or private social content in global inbox files.',
        authenticatedContent: 'Store authenticated/private evidence as project-private or restricted packets only.',
        deletion: 'Use source/dataset delete APIs so vectors, graph rows, and tombstones stay reconciled.',
        excludedLocalKeys: [
          'privacyBlur',
          'privacyVault',
          'godseye-notifications',
          'intel-browser-session',
          'runtime-api-keys',
          'oauth-refresh-tokens',
          'biometric-image-src',
        ],
        excludedRationale: 'Privacy vault, notification prefs, browser session cookies, and runtime API keys remain local-only and are intentionally excluded from World Memory manifests and ingest packets.',
      },
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    fs.writeFileSync(archivistPromptPath, [
      '# Archivist Agent Prompt',
      '',
      'You manage a persistent local Knowledge Vault for God’s Eye. The encrypted database is authoritative; this vault is a human-readable mirror for source drops and topic-atomic markdown pages.',
      '',
      'Rules:',
      '1. Topic atomicity: keep each wiki file focused on one specific concept, entity, strategy, source ecology, or investigation pattern.',
      '2. Interlinking: reference known or emerging concepts with [[double-bracket links]].',
      '3. Incremental updates: read existing files before patching; append new evidence with provenance instead of overwriting history.',
      '4. No duplicates: prefer aliases and redirects over duplicate pages for the same concept.',
      '5. Safety: never store credentials, cookies, auth headers, or private authenticated traces in global pages.',
      '6. Database-first: every durable fact should also be ingested as WorldMemoryBundle v1 / WorldMemoryIngestRequest so Neural Map, Intel Search, Notepad, Files, $ALCO, and app-wide search can recall it.',
      '',
      'Suggested tools for future supervised workers: list_files(directory), read_file(path), write_file(path, content), patch_file(path, search, replace), ingest_world_memory(packet).',
      '',
    ].join('\n'), { mode: 0o600 });
    fs.writeFileSync(readmePath, [
      '# God’s Eye ALCO V4 World Memory Receiver',
      '',
      'Point `GODS_EYE_WORLD_MEMORY_DIR` at this directory (or an SSD-mounted directory) before starting the app.',
      '',
      '## Cognee-style packet lifecycle',
      '',
      '1. Drop large source files or JSON bundles into `ingest/inbox`.',
      '2. Import them through the app/API as `WorldMemoryIngestRequest` or `WorldMemoryBundle v1`.',
      '3. The runtime retains encrypted chunks, source metadata and graph records. The separate meaning index can derive vectors from those records.',
      '4. Intel Search, Neural Map, $ALCO, Files, Notepad, Blackboard, and app-wide search can recall scoped memory by query/project/app/source.',
      '5. Optional file-system vault: place readable source drops in `raw/`; write topic-atomic markdown pages with [[wikilinks]] in `wiki/`; keep archivist tool instructions in `prompts/`.',
      '',
      '## Recommended bundle shape',
      '',
      'Use `WorldMemoryBundle v1`: datasets, sources, chunks, nodes, edges. Chunk text is indexed by the versioned embedding space; a supplied `embedding` is recorded as not retained (no versioned space), never mixed into search.',
      '',
      '## Safety',
      '',
      '- Keep raw authenticated/social/browser traces project-private or restricted.',
      '- Export with text only when you intend to move readable content.',
      '- Permanent delete removes source rows and vector rows; soft delete removes sources from recall while retaining tombstone/audit metadata.',
      '',
    ].join('\n'), { mode: 0o600 });
    return { storageRoot: this.worldMemoryRoot, ...dirs, manifestPath, readmePath, archivistPromptPath, preparedAt };
  }

  importWorldMemoryInbox(input: {
    datasetId?: string | null;
    projectId?: string | null;
    moveToProcessed?: boolean;
    maxFiles?: number;
    maxBytesPerFile?: number;
  } = {}): WorldMemoryInboxImportResult {
    const importedAt = nowIso();
    const storage = this.prepareWorldMemoryStorage();
    const maxFiles = Math.max(1, Math.min(Number(input.maxFiles || 100), 1_000));
    const maxBytesPerFile = Math.max(1_000, Math.min(Number(input.maxBytesPerFile || 100 * 1024 * 1024), 500 * 1024 * 1024));
    const fallbackDatasetId = input.datasetId || `ssd-world-model-${importedAt.slice(0, 10)}`;
    this.upsertWorldMemoryDataset({
      id: fallbackDatasetId,
      name: 'SSD World Model Inbox',
      description: 'Datasets imported through the SSD-backed world-memory receiver inbox.',
      projectId: input.projectId || null,
      sensitivity: 'internal',
      tags: ['ssd', 'world-model', 'inbox'],
      labels: ['SSD', 'World Model', 'Cognee-style ECL'],
      metadata: { importedAt, storageRoot: storage.storageRoot },
    });
    const allowed = new Set(['.json', '.jsonl', '.ndjson', '.txt', '.md', '.markdown', '.csv', '.tsv']);
    const skipped: WorldMemoryInboxImportResult['skipped'] = [];
    const importedFiles: WorldMemoryInboxImportResult['importedFiles'] = [];
    const batchDir = path.join(storage.processedDir, importedAt.replace(/[:.]/g, '-'));
    if (input.moveToProcessed !== false) fs.mkdirSync(batchDir, { recursive: true, mode: 0o700 });
    const entries = fs.readdirSync(storage.inboxDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .slice(0, maxFiles);

    const ingestRecord = (fileName: string, stat: fs.Stats, text: string, index: number, metadata: Record<string, unknown> = {}) => {
      const fingerprint = sha256(`${fileName}:${stat.size}:${stat.mtimeMs}:${index}`).slice(0, 18);
      const title = String(metadata.title || metadata.name || fileName).slice(0, 240);
      const tags = Array.from(new Set(['ssd-inbox', 'world-model', path.extname(fileName).slice(1).toLowerCase(), ...(Array.isArray(metadata.tags) ? metadata.tags.map(String) : [])].filter(Boolean)));
      const labels = Array.from(new Set([fileName, ...(Array.isArray(metadata.labels) ? metadata.labels.map(String) : [])].filter(Boolean))).slice(0, 24);
      const result = this.ingestWorldMemoryPacket({
        id: `wm_ssd_${fingerprint}`,
        title,
        sourceApp: 'world-memory-ssd',
        sourceKind: 'dataset_import',
        scopeKey: 'ssd-world-model',
        projectId: input.projectId || null,
        datasetId: typeof metadata.datasetId === 'string' ? metadata.datasetId : fallbackDatasetId,
        sensitivity: 'internal',
        text,
        tags,
        labels,
        metadata: {
          ...metadata,
          importedAt,
          originalFile: fileName,
          fileSize: stat.size,
          fileMtimeMs: stat.mtimeMs,
          receiver: 'world_memory_ssd_inbox_v1',
        },
      });
      return result.source.id;
    };

    for (const entry of entries) {
      const fullPath = path.join(storage.inboxDir, entry.name);
      if (path.dirname(fullPath) !== storage.inboxDir) {
        skipped.push({ file: entry.name, reason: 'path rejected' });
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!allowed.has(ext)) {
        skipped.push({ file: entry.name, reason: `unsupported extension ${ext || '(none)'}` });
        continue;
      }
      const stat = fs.statSync(fullPath);
      if (stat.size > maxBytesPerFile) {
        skipped.push({ file: entry.name, reason: `file too large (${stat.size} bytes > ${maxBytesPerFile})` });
        continue;
      }
      const sourceIds: string[] = [];
      const datasetIds = new Set<string>([fallbackDatasetId]);
      try {
        const raw = fs.readFileSync(fullPath, 'utf8');
        if (ext === '.json') {
          const parsed = JSON.parse(raw);
          if (parsed?.version === 1 && Array.isArray(parsed?.sources)) {
            const result = this.importWorldMemoryBundle(parsed, { defaultDatasetId: fallbackDatasetId });
            (parsed.sources || []).forEach((source: any) => { if (source?.id) sourceIds.push(String(source.id)); });
            (parsed.datasets || []).forEach((dataset: any) => { if (dataset?.id) datasetIds.add(String(dataset.id)); });
            if (!result.sources) skipped.push({ file: entry.name, reason: 'bundle contained no sources' });
          } else if (Array.isArray(parsed)) {
            parsed.slice(0, 5_000).forEach((record, index) => {
              sourceIds.push(ingestRecord(entry.name, stat, normalizeWorldMemoryText(record), index, typeof record === 'object' && record ? record as Record<string, unknown> : {}));
            });
          } else {
            sourceIds.push(ingestRecord(entry.name, stat, normalizeWorldMemoryText(parsed), 0, typeof parsed === 'object' && parsed ? parsed as Record<string, unknown> : {}));
          }
        } else if (ext === '.jsonl' || ext === '.ndjson') {
          raw.split(/\r?\n/g).map((line) => line.trim()).filter(Boolean).slice(0, 25_000).forEach((line, index) => {
            try {
              const record = JSON.parse(line);
              sourceIds.push(ingestRecord(entry.name, stat, normalizeWorldMemoryText(record), index, typeof record === 'object' && record ? record as Record<string, unknown> : {}));
            } catch {
              sourceIds.push(ingestRecord(entry.name, stat, line, index, { parseWarning: 'jsonl_line_not_json' }));
            }
          });
        } else {
          sourceIds.push(ingestRecord(entry.name, stat, raw, 0, { format: ext.slice(1) || 'text' }));
        }
        importedFiles.push({ file: entry.name, sourceIds, datasetIds: [...datasetIds], byteSize: stat.size });
        if (input.moveToProcessed !== false && sourceIds.length) {
          const targetPath = path.join(batchDir, entry.name);
          fs.renameSync(fullPath, targetPath);
        }
      } catch (error) {
        skipped.push({ file: entry.name, reason: error instanceof Error ? error.message : String(error) });
      }
    }

    return {
      storageRoot: storage.storageRoot,
      inboxDir: storage.inboxDir,
      processedDir: storage.processedDir,
      scanned: entries.length,
      importedSources: importedFiles.reduce((sum, file) => sum + file.sourceIds.length, 0),
      importedDatasets: new Set(importedFiles.flatMap((file) => file.datasetIds)).size,
      skipped,
      importedFiles,
      importedAt,
    };
  }

  private mirrorAgentMemoryToWorldMemory(memory: AgentMemory) {
    if (memory.containsAuthenticatedContent && memory.layer !== 'project_private') return;
    try {
      this.ingestWorldMemoryPacket({
        id: `wm_agent_${memory.id}`,
        title: memory.title,
        sourceApp: 'alco-v4-agent-memory',
        sourceKind: 'legacy_agent_memory',
        scopeKey: memory.scopeKey,
        projectId: memory.projectId,
        sensitivity: memory.containsAuthenticatedContent ? 'restricted' : 'internal',
        text: memory.content,
        tags: ['agent-memory', memory.layer, ...memory.tags].filter(Boolean),
        labels: [memory.domain, memory.claimType].filter(Boolean) as string[],
        entities: [],
        metadata: {
          agentMemoryId: memory.id,
          layer: memory.layer,
          domain: memory.domain,
          claimType: memory.claimType,
          confidence: memory.confidence,
          createdAt: memory.createdAt,
          updatedAt: memory.updatedAt,
        },
      });
    } catch {
      // World Memory is an acceleration layer; legacy AgentMemory remains authoritative if mirroring fails.
    }
  }

  private mirrorExistingAgentMemoriesToWorldMemory() {
    try {
      // Match listAgentMemories' existing 2,000-row ceiling/order, but do not keep
      // the entire decoded legacy corpus alive while each record is mirrored.
      // Mirroring only writes the acceleration tables, not this source table.
      const statement = this.db.prepare<[number, number], { payload_json: string }>(
        'SELECT payload_json FROM intel_agent_memories WHERE archived = 0 ORDER BY pinned DESC, confidence DESC, updated_at DESC LIMIT ? OFFSET ?',
      );
      for (let offset = 0; offset < 2_000; offset += 100) {
        const batch = statement.all(Math.min(100, 2_000 - offset), offset);
        for (const row of batch) {
          const memory = parseJson<AgentMemory>(row.payload_json, null as unknown as AgentMemory);
          if (memory) this.mirrorAgentMemoryToWorldMemory(memory);
        }
        if (batch.length < 100) break;
      }
    } catch {
      // The mirror is best-effort during startup; source tables remain authoritative.
    }
  }

  saveAgentMemory(input: Omit<AgentMemory, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string; updatedAt?: string }) {
    if (input.containsAuthenticatedContent && input.layer !== 'project_private') {
      throw Object.assign(new Error('Authenticated content may only be stored in project-private memory.'), { statusCode: 400 });
    }
    const at = nowIso();
    const value: AgentMemory = {
      ...input,
      id: input.id || id('imem'),
      createdAt: input.createdAt || at,
      updatedAt: input.updatedAt || at,
    };
    this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO intel_agent_memories
        (id, layer, scope_key, title, domain, claim_type, project_id, confidence, pinned, archived, contains_authenticated_content, expires_at, payload_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET layer = excluded.layer, scope_key = excluded.scope_key, title = excluded.title,
          domain = excluded.domain, claim_type = excluded.claim_type, project_id = excluded.project_id,
          confidence = excluded.confidence, pinned = excluded.pinned, archived = excluded.archived,
          contains_authenticated_content = excluded.contains_authenticated_content, expires_at = excluded.expires_at,
          payload_json = excluded.payload_json, updated_at = excluded.updated_at
      `).run(value.id, value.layer, value.scopeKey, value.title, value.domain || null, value.claimType || null, value.projectId || null, value.confidence, value.pinned ? 1 : 0, value.archived ? 1 : 0, value.containsAuthenticatedContent ? 1 : 0, value.expiresAt || null, stringify(value), value.createdAt, value.updatedAt);
      this.materializeAgentMemory(value);
    })();
    this.mirrorAgentMemoryToWorldMemory(value);
    return value;
  }

  listAgentMemories(filters: { layer?: AgentMemory['layer']; scopeKey?: string; projectId?: string; includeArchived?: boolean; limit?: number } = {}) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!filters.includeArchived) clauses.push('archived = 0');
    if (filters.layer) { clauses.push('layer = ?'); params.push(filters.layer); }
    if (filters.scopeKey) { clauses.push('scope_key = ?'); params.push(filters.scopeKey); }
    if (filters.projectId) { clauses.push('(project_id = ? OR project_id IS NULL)'); params.push(filters.projectId); }
    params.push(Math.max(1, Math.min(Number(filters.limit || 200), 2_000)));
    return this.db.prepare(`SELECT payload_json FROM intel_agent_memories ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY pinned DESC, confidence DESC, updated_at DESC LIMIT ?`).all(...params)
      .map((row: any) => parseJson<AgentMemory>(row.payload_json, null as unknown as AgentMemory)).filter(Boolean);
  }

  retrieveAgentMemories(input: { query: string; projectId?: string; excludedIds?: string[]; limit?: number }) {
    const materialized = this.listMaterializedMemoryRecords({ projectId: input.projectId, limit: 1_000 });
    const ranking = materialized.length
      ? rankHybridMemoryRecords({
        query: input.query,
        records: materialized,
        excludedIds: input.excludedIds,
        limit: input.limit,
      })
      : rankHybridAgentMemories({
      query: input.query,
      memories: this.listAgentMemories({ projectId: input.projectId, limit: 1_000 }),
      excludedIds: input.excludedIds,
      limit: input.limit,
    });
    this.recordMemoryRetrieval({ query: input.query, ranking });
    return ranking.map((entry) => entry.memory);
  }

  listMemoryRetrievalEvents(limit = 20) {
    const bounded = Math.max(1, Math.min(Number(limit) || 20, 100));
    return (this.db.prepare(`
      SELECT id, query_preview, selected_memory_ids_json, created_at
      FROM intel_memory_retrieval_events
      ORDER BY created_at DESC
      LIMIT ?
    `).all(bounded) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id || ''),
      queryPreview: String(row.query_preview || ''),
      selectedMemoryIds: parseJson<string[]>(String(row.selected_memory_ids_json || '[]'), []),
      createdAt: String(row.created_at || ''),
    }));
  }

  retrieveAgentMemoriesWithAudit(input: { query: string; projectId?: string; excludedIds?: string[]; limit?: number }) {
    const memories = this.retrieveAgentMemories(input);
    const events = this.listMemoryRetrievalEvents(1);
    return {
      memories,
      retrievalAudit: events[0] || null,
    };
  }

  getAgentMemoryGraph(input: string | { memoryId?: string; query?: string; projectId?: string; limit?: number } = {}) {
    const filters: { memoryId?: string; query?: string; projectId?: string; limit?: number } = typeof input === 'string'
      ? { memoryId: input }
      : input;
    let memoryIds = filters.memoryId ? [filters.memoryId] : [];
    if (!memoryIds.length && filters.query?.trim()) {
      memoryIds = this.retrieveAgentMemories({
        query: filters.query,
        projectId: filters.projectId,
        limit: filters.limit || 12,
      }).map((memory) => memory.id);
    }
    const boundedIds = Array.from(new Set(memoryIds)).slice(0, Math.max(1, Math.min(Number(filters.limit || 64), 128)));
    const where = boundedIds.length
      ? `WHERE memory_id IN (${boundedIds.map(() => '?').join(',')})`
      : '';
    const params = boundedIds;
    const documents = this.db.prepare(`SELECT * FROM intel_memory_documents ${where} ORDER BY updated_at DESC LIMIT 500`).all(...params);
    const nodes = this.db.prepare(`SELECT * FROM intel_memory_nodes ${where} ORDER BY weight DESC, label ASC LIMIT 2_000`).all(...params);
    const edges = this.db.prepare(`SELECT * FROM intel_memory_edges ${where} ORDER BY weight DESC, relation ASC LIMIT 4_000`).all(...params);
    return {
      query: filters.query || null,
      matchedMemoryIds: boundedIds,
      documents: documents.map((row: any) => ({
        memoryId: row.memory_id,
        contentHash: row.content_hash,
        embeddingMethod: row.embedding_method,
        embeddingDimensions: row.embedding_dimensions,
        tokens: parseJson<string[]>(row.tokens_json, []),
        metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      nodes: nodes.map((row: any) => ({
        id: row.id,
        memoryId: row.memory_id,
        nodeKey: row.node_key,
        label: row.label,
        kind: row.kind,
        weight: row.weight,
        payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
      })),
      edges: edges.map((row: any) => ({
        id: row.id,
        memoryId: row.memory_id,
        sourceNodeKey: row.source_node_key,
        targetNodeKey: row.target_node_key,
        relation: row.relation,
        weight: row.weight,
        payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
      })),
    };
  }

  deleteAgentMemory(memoryId: string, reason = 'operator_deleted') {
    const memory = this.listAgentMemories({ includeArchived: true, limit: 5_000 }).find((item) => item.id === memoryId);
    if (!memory) return false;
    const at = nowIso();
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM intel_memory_edges WHERE memory_id = ?').run(memoryId);
      this.db.prepare('DELETE FROM intel_memory_nodes WHERE memory_id = ?').run(memoryId);
      this.db.prepare('DELETE FROM intel_memory_documents WHERE memory_id = ?').run(memoryId);
      this.db.prepare('DELETE FROM intel_agent_memories WHERE id = ?').run(memoryId);
      this.db.prepare('INSERT INTO intel_memory_tombstones (id, former_memory_id, layer, scope_key, deletion_reason, deleted_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id('imt'), memoryId, memory.layer, memory.scopeKey, reason, at);
    })();
    this.deleteWorldMemorySource(`wm_agent_${memoryId}`, { reason: `agent_memory_${reason}` });
    return true;
  }

  resetAgentMemories(filters: { layer?: AgentMemory['layer']; scopeKey?: string; projectId?: string; preservePinned?: boolean; reason?: string } = {}) {
    const memories = this.listAgentMemories({ layer: filters.layer, scopeKey: filters.scopeKey, projectId: filters.projectId, includeArchived: true, limit: 5_000 })
      .filter((memory) => !(filters.preservePinned && memory.pinned));
    memories.forEach((memory) => this.deleteAgentMemory(memory.id, filters.reason || 'operator_reset'));
    return memories.length;
  }

  exportAgentMemoryBundle() {
    return {
      version: 1,
      exportedAt: nowIso(),
      memories: this.listAgentMemories({ includeArchived: true, limit: 5_000 }).filter((memory) => !memory.containsAuthenticatedContent),
      memoryGraph: this.listMaterializedMemoryRecords({ includeArchived: true, limit: 5_000 })
        .filter((record) => !record.memory.containsAuthenticatedContent)
        .map((record) => ({
          memoryId: record.memory.id,
          contentHash: record.contentHash,
          embedding: record.embedding,
          nodes: record.nodes,
          edges: record.edges,
          tokens: record.tokens,
        })),
      patches: this.listLearningPatches({ limit: 5_000 }),
      promptModules: this.listPromptModuleVersions(),
    };
  }

  importAgentMemoryBundle(bundle: any, replace = false) {
    if (!bundle || typeof bundle !== 'object' || Number(bundle.version) !== 1) {
      throw Object.assign(new Error('Unsupported V4 memory bundle.'), { statusCode: 400 });
    }
    const imported = { memories: 0, patches: 0, promptModules: 0 };
    this.db.transaction(() => {
      if (replace) {
        this.db.prepare('DELETE FROM intel_agent_memories').run();
      }
      for (const memory of Array.isArray(bundle.memories) ? bundle.memories : []) {
        if (!memory || memory.containsAuthenticatedContent || memory.id === RETIRED_LEGACY_ALCO_MEMORY_ID) continue;
        this.saveAgentMemory(memory);
        imported.memories += 1;
      }
      for (const patch of Array.isArray(bundle.patches) ? bundle.patches : []) {
        if (!patch?.reversible) continue;
        this.saveLearningPatch(patch);
        imported.patches += 1;
      }
      for (const prompt of Array.isArray(bundle.promptModules) ? bundle.promptModules : []) {
        if (!prompt?.moduleKey || !prompt?.body) continue;
        this.savePromptModuleVersion({ ...prompt, status: 'draft' });
        imported.promptModules += 1;
      }
    })();
    return imported;
  }

  saveQueryPerformance(input: QueryPerformanceRecord) {
    this.db.prepare(`
      INSERT INTO intel_query_performance (id, run_id, query_node_id, domain, claim_type, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json
    `).run(input.id, input.runId, input.queryNodeId, input.domain, input.claimType, stringify(input), input.createdAt);
    return input;
  }

  saveLearningPatch(input: Omit<LearningPatch, 'id' | 'createdAt' | 'updatedAt'> & { id?: string; createdAt?: string; updatedAt?: string }) {
    if (!input.reversible) throw Object.assign(new Error('Only reversible learning patches may enter the automatic learning registry.'), { statusCode: 400 });
    const at = nowIso();
    const value: LearningPatch = { ...input, id: input.id || id('ilp'), createdAt: input.createdAt || at, updatedAt: input.updatedAt || at };
    this.db.prepare(`
      INSERT INTO intel_learning_patches
      (id, patch_type, target_component, status, scope, reversible, comparable_cases, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, comparable_cases = excluded.comparable_cases, payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `).run(value.id, value.patchType, value.targetComponent, value.status, value.scope, 1, value.comparableCases, stringify(value), value.createdAt, value.updatedAt);
    return value;
  }

  listLearningPatches(filters: { status?: LearningPatch['status']; limit?: number } = {}) {
    const params: unknown[] = [];
    const where = filters.status ? 'WHERE status = ?' : '';
    if (filters.status) params.push(filters.status);
    params.push(Math.max(1, Math.min(Number(filters.limit || 200), 5_000)));
    return this.db.prepare(`SELECT payload_json FROM intel_learning_patches ${where} ORDER BY updated_at DESC LIMIT ?`).all(...params)
      .map((row: any) => parseJson<LearningPatch>(row.payload_json, null as unknown as LearningPatch)).filter(Boolean);
  }

  deployLearningPatch(patchId: string, status: PatchDeployment['status'], rolloutPercent: number, metrics: { before?: Record<string, number>; after?: Record<string, number> } = {}) {
    const patch = this.listLearningPatches({ limit: 5_000 }).find((item) => item.id === patchId);
    if (!patch) throw Object.assign(new Error('Learning patch not found.'), { statusCode: 404 });
    const requiredCases = ['prompt_patch', 'source_atlas_patch', 'claim_linter_patch', 'routing_threshold_patch'].includes(patch.patchType) ? 30 : 10;
    if ((status === 'limited_rollout' || status === 'active') && patch.comparableCases < requiredCases) {
      throw Object.assign(new Error(`Patch requires ${requiredCases} comparable audited cases before rollout.`), { statusCode: 409 });
    }
    const deployment: PatchDeployment = {
      id: id('ipd'),
      patchId,
      status,
      rolloutPercent: Math.max(0, Math.min(100, rolloutPercent)),
      metricsBefore: metrics.before || {},
      metricsAfter: metrics.after || {},
      rollbackReason: null,
      startedAt: nowIso(),
      endedAt: null,
    };
    this.db.prepare('INSERT INTO intel_patch_deployments (id, patch_id, status, rollout_percent, payload_json, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(deployment.id, patchId, status, deployment.rolloutPercent, stringify(deployment), deployment.startedAt, null);
    const patchStatus: LearningPatch['status'] = status === 'active' ? 'default_enabled' : status === 'limited_rollout' ? 'limited_rollout' : 'shadow_test';
    this.saveLearningPatch({ ...patch, status: patchStatus, updatedAt: nowIso() });
    return deployment;
  }

  rollbackLearningPatch(patchId: string, reason: string) {
    const patch = this.listLearningPatches({ limit: 5_000 }).find((item) => item.id === patchId);
    if (!patch) throw Object.assign(new Error('Learning patch not found.'), { statusCode: 404 });
    this.db.prepare("UPDATE intel_patch_deployments SET status = 'rolled_back', ended_at = ? WHERE patch_id = ? AND status IN ('shadow','limited_rollout','active')")
      .run(nowIso(), patchId);
    return this.saveLearningPatch({ ...patch, status: 'reverted', updatedAt: nowIso() });
  }

  savePromptModuleVersion(input: Omit<PromptModuleVersion, 'id' | 'version' | 'checksum' | 'createdAt' | 'updatedAt'> & { id?: string; version?: number; checksum?: string; createdAt?: string; updatedAt?: string }) {
    const latest = this.db.prepare('SELECT MAX(version) AS value FROM intel_prompt_module_versions WHERE module_key = ?').get(input.moduleKey) as any;
    const at = nowIso();
    const value: PromptModuleVersion = {
      ...input,
      id: input.id || id('ipmv'),
      version: input.version || Number(latest?.value || 0) + 1,
      checksum: input.checksum || sha256(input.body),
      createdAt: input.createdAt || at,
      updatedAt: input.updatedAt || at,
    };
    this.db.transaction(() => {
      if (value.status === 'active') this.db.prepare("UPDATE intel_prompt_module_versions SET status = 'archived' WHERE module_key = ? AND status = 'active'").run(value.moduleKey);
      this.db.prepare(`
        INSERT INTO intel_prompt_module_versions
        (id, module_key, version, status, model_tier, checksum, payload_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload_json = excluded.payload_json, updated_at = excluded.updated_at
      `).run(value.id, value.moduleKey, value.version, value.status, value.modelTier, value.checksum, stringify(value), value.createdAt, value.updatedAt);
    })();
    return value;
  }

  listPromptModuleVersions(moduleKey?: string) {
    const rows = moduleKey
      ? this.db.prepare('SELECT payload_json FROM intel_prompt_module_versions WHERE module_key = ? ORDER BY version DESC').all(moduleKey)
      : this.db.prepare('SELECT payload_json FROM intel_prompt_module_versions ORDER BY module_key, version DESC').all();
    return rows.map((row: any) => parseJson<PromptModuleVersion>(row.payload_json, null as unknown as PromptModuleVersion)).filter(Boolean);
  }

  saveComparisonPair(input: ComparisonPair) {
    this.db.prepare(`
      INSERT INTO intel_comparison_pairs
      (id, parent_run_id, v3_run_id, v4_run_id, input_hash, budget_hash, status, human_verdict, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, human_verdict = excluded.human_verdict, completed_at = excluded.completed_at
    `).run(input.id, input.parentRunId, input.v3RunId, input.v4RunId, input.inputHash, input.budgetHash, input.status, input.humanVerdict || null, input.createdAt, input.completedAt || null);
    return input;
  }

  saveSkillVersion(input: Omit<IntelSkillVersion, 'id' | 'version' | 'createdAt'> & { version?: number }) {
    const latest = this.db.prepare('SELECT MAX(version) AS value FROM intel_skill_versions WHERE skill_id = ?').get(input.skillId) as any;
    const skill: IntelSkillVersion = { ...input, id: id('iskv'), version: input.version || Number(latest?.value || 0) + 1, createdAt: nowIso() };
    this.db.transaction(() => {
      if (skill.status === 'active') this.db.prepare("UPDATE intel_skill_versions SET status = 'superseded' WHERE skill_id = ? AND status = 'active'").run(skill.skillId);
      this.db.prepare('INSERT INTO intel_skill_versions (id, skill_id, version, payload_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(skill.id, skill.skillId, skill.version, stringify(skill), skill.status, skill.createdAt);
    })();
    return skill;
  }

  listSkillVersions(skillId?: string) {
    const rows = skillId
      ? this.db.prepare('SELECT * FROM intel_skill_versions WHERE skill_id = ? ORDER BY version DESC').all(skillId)
      : this.db.prepare('SELECT * FROM intel_skill_versions ORDER BY created_at DESC').all();
    return rows.map((row: any) => parseJson<IntelSkillVersion>(row.payload_json, null as unknown as IntelSkillVersion)).filter(Boolean);
  }
}

let runtimeStore: IntelRuntimeStore | null = null;

export function getIntelRuntimeStore() {
  if (!runtimeStore) runtimeStore = new IntelRuntimeStore();
  return runtimeStore;
}
