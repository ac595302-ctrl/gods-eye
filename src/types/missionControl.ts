export type MissionAutonomyMode = 'manual' | 'enabled-autonomous' | 'held-for-review';

export type MissionStatus = 'draft' | 'enabled' | 'disabled' | 'paused' | 'archived';

export type MissionRunStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'held-for-review';

export type MissionStepStatus = 'queued' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled';

export type MissionArtifactType =
  | 'article-cluster'
  | 'evidence-bundle'
  | 'intel-search-packet'
  | 'dossier-packet'
  | 'timeline-packet'
  | 'world-map-layer'
  | 'gmail-draft'
  | 'gmail-delivery'
  | 'model-analysis'
  | 'app-tool-result'
  | 'diagnostic';

export type MissionSignalSeverity = 'low' | 'medium' | 'high' | 'critical';

export type MissionModelRouteClass =
  | 'brute'
  | 'research'
  | 'reasoning'
  | 'red_team'
  | 'editor'
  | 'delivery';

export interface MissionTrigger {
  id: string;
  type: 'interval' | 'manual' | 'event' | 'threshold';
  enabled: boolean;
  intervalMinutes?: number;
  cooldownMinutes?: number;
  maxRuntimeSeconds?: number;
  minConfidence?: number;
  query?: string;
  topic?: string;
  regions?: string[];
  entities?: string[];
  keywords?: string[];
}

export interface MissionStep {
  id: string;
  order: number;
  name: string;
  toolId: string;
  enabled: boolean;
  config: Record<string, unknown>;
  aiFallback?: boolean;
}

export interface DeliveryRecipientGroup {
  id: string;
  name: string;
  emailAddresses: string[];
  allowedMissionTypes: string[];
  minConfidence: number;
  maxFrequencyMinutes: number;
  quietHours?: {
    enabled: boolean;
    startHour: number;
    endHour: number;
    timezone: string;
  };
}

export interface GmailReplyPolicy {
  id: string;
  name: string;
  enabled: boolean;
  allowedSenders: string[];
  allowedDomains: string[];
  subjectIncludes: string[];
  threadLabels: string[];
  allowedMissionTypes: string[];
  minConfidence: number;
  cooldownMinutes: number;
  forbiddenTerms: string[];
  autonomyLevel: 'hold' | 'draft' | 'send';
  lastTriggeredAt?: number;
}

export interface DeliveryPolicy {
  enabled: boolean;
  channel: 'gmail';
  autonomy: 'hold' | 'send';
  recipientGroupIds: string[];
  minConfidence: number;
  quietHoursRespect: boolean;
  includeEvidenceBundle: boolean;
  includePlainText: boolean;
}

export interface MissionDefinition {
  id: string;
  templateId?: string;
  name: string;
  description: string;
  type: string;
  status: MissionStatus;
  autonomyMode: MissionAutonomyMode;
  triggers: MissionTrigger[];
  steps: MissionStep[];
  deliveryPolicy: DeliveryPolicy;
  modelPolicy: Record<MissionModelRouteClass, string>;
  budgets: {
    maxToolCalls: number;
    maxModelCalls: number;
    maxRuntimeSeconds: number;
    maxArticles: number;
  };
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
  nextRunAt?: number;
  metadata?: Record<string, unknown>;
}

export interface MissionSignal {
  id: string;
  missionId: string;
  runId: string;
  title: string;
  summary: string;
  severity: MissionSignalSeverity;
  confidence: number;
  sourceApp: string;
  sourceIds: string[];
  evidenceArtifactIds: string[];
  createdAt: number;
  data?: Record<string, unknown>;
}

export interface MissionArtifact {
  id: string;
  missionId: string;
  runId: string;
  sessionId?: string;
  type: MissionArtifactType;
  title: string;
  summary: string;
  sourceApp: string;
  targetApp?: string;
  payload: unknown;
  citations: Array<{ title: string; url?: string; source?: string }>;
  confidence: number;
  reviewState: 'accepted' | 'needs-review' | 'quarantined';
  createdAt: number;
  modelTrace?: MissionModelTrace[];
}

export interface MissionToolCall {
  id: string;
  missionId: string;
  runId: string;
  toolId: string;
  name: string;
  status: MissionStepStatus;
  startedAt: number;
  finishedAt?: number;
  input: unknown;
  output?: unknown;
  error?: string;
}

export interface MissionModelTrace {
  id: string;
  runId: string;
  role: string;
  routeClass: MissionModelRouteClass;
  provider: string;
  model: string;
  promptTemplate: string;
  cacheHint?: string;
  tokenBudget?: number;
  status: MissionStepStatus;
  confidence?: number;
  uncertainty?: string[];
  createdAt: number;
}

export interface DeliveryRecord {
  id: string;
  missionId?: string;
  runId?: string;
  channel: 'gmail';
  type: 'send' | 'reply';
  status:
    | 'queued'
    | 'awaiting_approval'
    | 'sent'
    | 'held'
    | 'failed'
    | 'denied'
    | 'expired'
    | 'stale'
    | 'failed_before_send'
    | 'unknown_external_outcome';
  to: string[];
  subject: string;
  messageId?: string;
  threadId?: string;
  approvalId?: string;
  evidenceBundleId?: string;
  confidence?: number;
  error?: string;
  createdAt: number;
  sentAt?: number;
  payload?: Record<string, unknown>;
}

export interface MissionRun {
  id: string;
  missionId: string;
  status: MissionRunStatus;
  startedAt: number;
  finishedAt?: number;
  triggerType: MissionTrigger['type'];
  summary: string;
  confidence: number;
  stepCount: number;
  toolCallCount: number;
  artifactCount: number;
  signalCount: number;
  deliveryCount: number;
  error?: string;
  control?: {
    pauseRequested?: boolean;
    cancelRequested?: boolean;
  };
}

export interface AppToolManifest {
  id: string;
  appId: string;
  name: string;
  description: string;
  deterministic: boolean;
  aiFallback: boolean;
  inputSchema: Record<string, unknown>;
  outputTypes: MissionArtifactType[];
}

export interface AppToolResult {
  status: 'completed' | 'partial' | 'skipped' | 'failed';
  summary: string;
  confidence: number;
  artifacts?: MissionArtifact[];
  signals?: MissionSignal[];
  graphPackets?: unknown[];
  data?: unknown;
  error?: string;
}

export interface MissionControlSnapshot {
  missions: MissionDefinition[];
  runs: MissionRun[];
  artifacts: MissionArtifact[];
  signals: MissionSignal[];
  toolCalls: MissionToolCall[];
  deliveries: DeliveryRecord[];
  recipientGroups: DeliveryRecipientGroup[];
  replyPolicies: GmailReplyPolicy[];
  paused: boolean;
}
