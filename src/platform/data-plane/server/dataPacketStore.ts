import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { smallPageCache } from '../../process/server/pageCaches';
import { featureDataRegistry, type FeatureDataRegistry } from '../../featureDataRegistry';
import { compileDataFilter, createDataFilterDefinition, evaluateDataFilter, type DataFilterDefinition } from '../runtime/dataFilterEngine';
import {
  compareDataPacketRecipes,
  compileDataPacketRecipe,
  createDataPacketRecipe,
  createGovernedDataPacketInstance,
  previewDataPacketRecipe,
  type CompiledDataPacketPlan,
  type DataPacketRecipe,
  type DataPacketRecipeComparison,
  type DataPacketRecipeInput,
  type DataPacketRecipePreview,
  type DataPacketSourceRecordReference,
  type DataPacketTransformationLineageStep,
  type GovernedDataPacketInstance,
} from '../../../types/dataPacketRecipe';
import { createDataFlowQuarantineRecord, createDataLineageRecord, type DataFlowQuarantineRecord, type DataLineageEdge, type DataLineageRecord } from '../../../types/dataFlow';
import {
  dataPlaneDigest,
  decideServerDataScope,
  type DataPlaneJsonSchema,
  type DataPlaneJsonValue,
  type DataPlaneProvenance,
  type DataQuarantineReason,
  type ServerDataScopeEnvelope,
  type ServerDataScopeEnvelopeInput,
} from '../../../types/featureData';
import { getIntelRuntimeStore, type IntelRuntimeStore } from '../../memory/server/intelRuntimeStore';
import { godsEyeDataPath } from '../../../server/dataDirectory';

type Sqlite = Database.Database;
type JsonObject = Record<string, unknown>;

export interface StoredDataPacketRecipe {
  readonly recipe: DataPacketRecipe;
  /** Publication lifecycle is separate so immutable recipe content is never rewritten when superseded. */
  readonly lifecycleStatus: DataPacketRecipe['status'];
  readonly preview: DataPacketRecipePreview;
  readonly plan?: CompiledDataPacketPlan;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly publishedAt?: string;
  readonly supersedesVersion?: number;
  readonly rollbackOfVersion?: number;
}

export interface DataPacketInputRecord {
  readonly sourceIndex: number;
  readonly sourceRecordId: string;
  readonly observedAt: string;
  readonly evidenceReferences: readonly string[];
  readonly provenance: readonly DataPlaneProvenance[];
  readonly payload: DataPlaneJsonValue;
}

export interface ExecuteDataPacketRecipeInput {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly recipeId: string;
  readonly recipeVersion?: number;
  readonly packetKind: string;
  readonly idempotencyKey: string;
  readonly actorId: string;
  readonly grantedPermissionScopes: readonly string[];
  readonly scope: ServerDataScopeEnvelopeInput;
  readonly records: readonly DataPacketInputRecord[];
  readonly filterDefinition?: DataFilterDefinition;
  readonly now?: string;
}

export interface StoredDataPacketRun {
  readonly id: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly recipeId: string;
  readonly recipeVersion: number;
  readonly recipeHash: string;
  readonly planHash: string;
  readonly requestDigest: string;
  readonly filterId?: string;
  readonly filterVersion?: number;
  readonly filterHash?: string;
  readonly status: 'completed' | 'partially_quarantined' | 'quarantined' | 'failed';
  readonly idempotencyKey: string;
  readonly actorId: string;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly inputCount: number;
  readonly packetCount: number;
  readonly quarantineCount: number;
  readonly packetIds: readonly string[];
  readonly quarantineIds: readonly string[];
  readonly error?: string;
}

export interface DataPacketRunResult {
  readonly run: StoredDataPacketRun;
  readonly packets: readonly GovernedDataPacketInstance[];
  readonly lineage: readonly DataLineageRecord[];
  readonly quarantine: readonly DataFlowQuarantineRecord[];
  readonly replayed: boolean;
}

export interface DataPacketDeliveryRequest {
  readonly packet: GovernedDataPacketInstance;
  readonly destination: GovernedDataPacketInstance['destinationBindings'][number];
  readonly actorId: string;
}

export interface DataPacketDeliveryResult {
  readonly status: 'pending' | 'delivered' | 'failed' | 'quarantined';
  readonly attemptedAt: string;
  readonly receiptId?: string;
  readonly error?: string;
}

export type DataPacketDestinationDispatcher = (request: DataPacketDeliveryRequest) => Promise<DataPacketDeliveryResult> | DataPacketDeliveryResult;

function httpError(statusCode: number, message: string) { return Object.assign(new Error(message), { statusCode }); }
function badRequest(message: string) { return httpError(400, message); }
function forbidden(message: string) { return httpError(403, message); }
function notFound(message: string) { return httpError(404, message); }
function conflict(message: string) { return httpError(409, message); }
function nowIso() { return new Date().toISOString(); }
function parseJson<T>(value: unknown): T { return JSON.parse(String(value)) as T; }
function asJsonValue(value: unknown): DataPlaneJsonValue { return JSON.parse(JSON.stringify(value ?? null)) as DataPlaneJsonValue; }
function unique(values: readonly string[]) { return Array.from(new Set(values.map((value) => String(value).trim()).filter(Boolean))).sort(); }
function finiteTimestamp(value: unknown) { return typeof value === 'string' && Number.isFinite(new Date(value).getTime()); }
function recordDigest(value: unknown) { return `record:${dataPlaneDigest(value)}`; }
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

function packetRunRequestDigest(input: ExecuteDataPacketRecipeInput, recipeVersion: number) {
  return `packet-request:${dataPlaneDigest({
    workspaceId: input.workspaceId,
    sessionId: input.sessionId,
    actorId: input.actorId,
    recipeId: input.recipeId,
    recipeVersion,
    packetKind: input.packetKind,
    grantedPermissionScopes: [...input.grantedPermissionScopes].sort(),
    scope: input.scope,
    records: input.records,
    filterDefinition: input.filterDefinition || null,
  })}`;
}

function getPath(value: unknown, propertyPath: string): unknown {
  return propertyPath.split('.').filter(Boolean).reduce<unknown>((current, segment) => {
    if (!current || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      const index = Number(segment);
      return Number.isInteger(index) ? current[index] : undefined;
    }
    return (current as JsonObject)[segment];
  }, value);
}

function setPath(target: JsonObject, propertyPath: string, value: unknown) {
  const parts = propertyPath.split('.').filter(Boolean);
  if (!parts.length) throw badRequest('Field mapping destination paths cannot be empty.');
  let current = target;
  parts.forEach((part, index) => {
    if (index === parts.length - 1) current[part] = value;
    else {
      const next = current[part];
      if (!next || typeof next !== 'object' || Array.isArray(next)) current[part] = {};
      current = current[part] as JsonObject;
    }
  });
}

function deletePath(target: JsonObject, propertyPath: string) {
  const parts = propertyPath.split('.').filter(Boolean);
  if (!parts.length) return;
  const owner = getPath(target, parts.slice(0, -1).join('.'));
  if (owner && typeof owner === 'object' && !Array.isArray(owner)) delete (owner as JsonObject)[parts[parts.length - 1]!];
}

function normalizeText(value: unknown) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ') : value;
}

function selectorMatches(selector: DataPacketRecipe['sourceSelectors'][number], record: DataPacketInputRecord) {
  const actual = getPath(record.payload, selector.path);
  if (selector.operator === 'exists') return typeof actual !== 'undefined' && actual !== null;
  const normalize = (value: unknown) => selector.caseSensitive ? String(value ?? '') : String(value ?? '').toLocaleLowerCase('en-US');
  if (selector.operator === 'equals') return normalize(actual) === normalize(selector.value);
  if (selector.operator === 'not_equals') return normalize(actual) !== normalize(selector.value);
  if (selector.operator === 'contains') return normalize(actual).includes(normalize(selector.value));
  if (selector.operator === 'in') return Array.isArray(selector.value) && selector.value.some((value) => normalize(value) === normalize(actual));
  return false;
}

function schemaIssues(schema: DataPlaneJsonSchema | undefined, value: unknown, propertyPath = '$'): DataQuarantineReason[] {
  if (!schema) return [];
  const issues: DataQuarantineReason[] = [];
  const acceptedTypes = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const valueType = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value;
  if (acceptedTypes.length && !acceptedTypes.includes(valueType) && !(valueType === 'integer' && acceptedTypes.includes('number'))) {
    issues.push({ code: 'schema_type_mismatch', message: `${propertyPath} must be ${acceptedTypes.join(' or ')}; received ${valueType}.`, path: propertyPath, severity: 'error' });
    return issues;
  }
  if (schema.enum && !schema.enum.some((candidate) => dataPlaneDigest(candidate) === dataPlaneDigest(value))) issues.push({ code: 'schema_enum_mismatch', message: `${propertyPath} is not an allowed value.`, path: propertyPath, severity: 'error' });
  if (Object.prototype.hasOwnProperty.call(schema, 'const') && dataPlaneDigest(schema.const) !== dataPlaneDigest(value)) issues.push({ code: 'schema_const_mismatch', message: `${propertyPath} does not match the required constant.`, path: propertyPath, severity: 'error' });
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const object = value as JsonObject;
    (schema.required || []).forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(object, key)) issues.push({ code: 'schema_required_missing', message: `${propertyPath}.${key} is required.`, path: `${propertyPath}.${key}`, severity: 'error' });
    });
    Object.entries(schema.properties || {}).forEach(([key, child]) => {
      if (Object.prototype.hasOwnProperty.call(object, key)) issues.push(...schemaIssues(child, object[key], `${propertyPath}.${key}`));
    });
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties || {}));
      Object.keys(object).filter((key) => !allowed.has(key)).forEach((key) => issues.push({ code: 'schema_additional_property', message: `${propertyPath}.${key} is not allowed.`, path: `${propertyPath}.${key}`, severity: 'error' }));
    }
  }
  if (Array.isArray(value) && schema.items && !Array.isArray(schema.items)) value.forEach((item, index) => issues.push(...schemaIssues(schema.items as DataPlaneJsonSchema, item, `${propertyPath}.${index}`)));
  return issues;
}

function sensitivityRank(value: DataPacketRecipe['sensitivity']) { return ['public', 'internal', 'sensitive', 'restricted'].indexOf(value); }

interface Candidate {
  readonly records: readonly DataPacketInputRecord[];
  readonly context: JsonObject;
}

function buildCandidates(recipe: DataPacketRecipe, records: readonly DataPacketInputRecord[]): Candidate[] {
  const selected = records;
  if (!recipe.joins.length) return selected.map((record) => ({ records: [record], context: { ...(record.payload && typeof record.payload === 'object' && !Array.isArray(record.payload) ? record.payload as JsonObject : { value: record.payload }), sources: { [record.sourceIndex]: record.payload } } }));
  let candidates: Candidate[] = selected.filter((record) => record.sourceIndex === recipe.joins[0]!.sourceIndex).map((record) => ({ records: [record], context: { ...(record.payload as JsonObject), sources: { [record.sourceIndex]: record.payload } } }));
  for (const join of recipe.joins) {
    const targets = selected.filter((record) => record.sourceIndex === join.targetIndex);
    const next: Candidate[] = [];
    for (const candidate of candidates) {
      const sourceRecord = candidate.records.find((record) => record.sourceIndex === join.sourceIndex);
      const sourceValue = getPath(sourceRecord?.payload, join.sourcePath);
      const matches = targets.filter((target) => dataPlaneDigest(getPath(target.payload, join.targetPath)) === dataPlaneDigest(sourceValue)).slice(0, join.maxMatches);
      if (!matches.length && join.kind === 'left') next.push(candidate);
      matches.forEach((target) => next.push({
        records: [...candidate.records, target],
        context: { ...candidate.context, sources: { ...((candidate.context.sources as JsonObject) || {}), [target.sourceIndex]: target.payload } },
      }));
    }
    candidates = next;
  }
  return candidates;
}

function applyRecipe(recipe: DataPacketRecipe, candidate: Candidate, timestamp: string) {
  let output: JsonObject = {};
  const lineage: DataPacketTransformationLineageStep[] = [];
  const addStep = (stepId: string, kind: DataPacketTransformationLineageStep['kind'], before: unknown, after: unknown, explanation?: string, definitionVersion?: number) => lineage.push({ stepId, kind, inputDigest: recordDigest(before), outputDigest: recordDigest(after), recordedAt: timestamp, ...(explanation ? { explanation } : {}), ...(definitionVersion ? { definitionVersion } : {}) });
  for (const mapping of recipe.fieldMappings) {
    const before = output;
    let value = getPath(candidate.context, mapping.sourcePath);
    if (typeof value === 'undefined') value = candidate.records.length === 1 ? getPath(candidate.records[0]!.payload, mapping.sourcePath) : undefined;
    if (typeof value === 'undefined') value = mapping.defaultValue;
    if (typeof value === 'undefined' && mapping.required) throw Object.assign(new Error(`Required mapping ${mapping.id} could not resolve ${mapping.sourcePath}.`), { reasonCode: 'required_mapping_missing', reasonPath: mapping.sourcePath });
    if (typeof value !== 'undefined') setPath(output, mapping.destinationPath, asJsonValue(value));
    addStep(`map:${mapping.id}`, 'map', before, output, `${mapping.sourcePath} → ${mapping.destinationPath}`);
  }
  for (const alias of recipe.aliases) {
    const before = output;
    const visit = (value: unknown): unknown => {
      if (typeof value === 'string' && alias.aliases.some((candidateAlias) => candidateAlias.toLocaleLowerCase('en-US') === value.toLocaleLowerCase('en-US'))) return alias.canonical;
      if (Array.isArray(value)) return value.map(visit);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as JsonObject).map(([key, item]) => [key, visit(item)]));
      return value;
    };
    output = visit(output) as JsonObject;
    addStep(`alias:${alias.canonical}`, 'alias', before, output);
  }
  for (const ontology of recipe.ontology) {
    const before = output;
    const current = getPath(output, 'type');
    if (typeof current === 'string' && current.toLocaleLowerCase('en-US') === ontology.sourceType.toLocaleLowerCase('en-US')) setPath(output, 'type', ontology.canonicalType);
    addStep(`ontology:${ontology.sourceType}`, 'ontology', before, output, `Mapped ${ontology.sourceType} to ${ontology.canonicalType} at confidence ${ontology.confidence}.`);
  }
  for (const transform of recipe.transforms) {
    const before = output;
    const config = transform.config || {};
    if (transform.operation === 'select') {
      const selected: JsonObject = {};
      const paths = Array.isArray(config.paths) ? config.paths.map(String) : transform.fieldMappingIds.map((id) => recipe.fieldMappings.find((mapping) => mapping.id === id)?.destinationPath).filter(Boolean) as string[];
      paths.forEach((fieldPath) => { const value = getPath(output, fieldPath); if (typeof value !== 'undefined') setPath(selected, fieldPath, value); });
      output = selected;
    } else if (transform.operation === 'rename') {
      const from = String(config.from || ''); const to = String(config.to || '');
      const value = getPath(output, from); if (from && to && typeof value !== 'undefined') { setPath(output, to, value); deletePath(output, from); }
    } else if (transform.operation === 'normalize_text') {
      transform.fieldMappingIds.forEach((id) => { const fieldPath = recipe.fieldMappings.find((mapping) => mapping.id === id)?.destinationPath; if (fieldPath) setPath(output, fieldPath, normalizeText(getPath(output, fieldPath))); });
    } else if (transform.operation === 'coerce') {
      const fieldPath = String(config.path || ''); const type = String(config.type || ''); const value = getPath(output, fieldPath);
      if (fieldPath) setPath(output, fieldPath, type === 'number' ? Number(value) : type === 'boolean' ? Boolean(value) : type === 'string' ? String(value ?? '') : value);
    } else if (transform.operation === 'derive') {
      const fieldPath = String(config.path || ''); if (fieldPath && Object.prototype.hasOwnProperty.call(config, 'value')) setPath(output, fieldPath, config.value);
    } else if (transform.operation === 'redact') {
      (Array.isArray(config.paths) ? config.paths.map(String) : []).forEach((fieldPath) => deletePath(output, fieldPath));
    } else if (transform.operation === 'deduplicate') {
      // Run-level content-hash deduplication happens after all transforms.
    } else throw Object.assign(new Error(`Transform ${transform.id} has no supported deterministic operation.`), { reasonCode: 'unsupported_transform' });
    addStep(`transform:${transform.id}`, 'transform', before, output, transform.operation, transform.version);
  }
  return { payload: asJsonValue(output), lineage };
}

export class DataPacketStore {
  readonly path: string;
  private readonly db: Sqlite;
  private readonly registry: FeatureDataRegistry;
  private readonly destinationDispatcher?: DataPacketDestinationDispatcher;

  constructor(filePath = process.env.GODS_EYE_DATA_PACKET_DB || godsEyeDataPath('data-packets.sqlite'), registry = featureDataRegistry, destinationDispatcher?: DataPacketDestinationDispatcher) {
    this.path = filePath;
    this.registry = registry;
    this.destinationDispatcher = destinationDispatcher;
    if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    this.db = smallPageCache(new Database(filePath));
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.migrate();
  }

  close() { this.db.close(); }

  private migrate() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS data_packet_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL,applied_at TEXT NOT NULL);`);
    const version = 1;
    const name = 'governed-packet-recipes-runs-lineage-quarantine';
    const checksum = crypto.createHash('sha256').update(`${version}:${name}`).digest('hex');
    const existing = this.db.prepare('SELECT checksum FROM data_packet_migrations WHERE version=?').get(version) as { checksum: string } | undefined;
    if (existing && existing.checksum !== checksum) throw new Error('Data-packet migration checksum mismatch.');
    if (!existing) this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE data_packet_recipe_versions(
          recipe_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version > 0), status TEXT NOT NULL,
          recipe_json TEXT NOT NULL, preview_json TEXT NOT NULL, plan_json TEXT, content_hash TEXT NOT NULL,
          created_at TEXT NOT NULL, created_by TEXT NOT NULL, published_at TEXT,
          supersedes_version INTEGER, rollback_of_version INTEGER,
          PRIMARY KEY(recipe_id,version), UNIQUE(recipe_id,content_hash)
        );
        CREATE INDEX data_packet_recipe_status ON data_packet_recipe_versions(status,recipe_id,version DESC);
        CREATE TABLE data_packet_recipe_publications(recipe_id TEXT PRIMARY KEY,version INTEGER NOT NULL,published_at TEXT NOT NULL,actor_id TEXT NOT NULL);
        CREATE TABLE data_packet_runs(
          id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, session_id TEXT NOT NULL,
          recipe_id TEXT NOT NULL, recipe_version INTEGER NOT NULL, recipe_hash TEXT NOT NULL, plan_hash TEXT NOT NULL,
          filter_id TEXT, filter_version INTEGER, filter_hash TEXT, status TEXT NOT NULL,
          idempotency_key TEXT NOT NULL, actor_id TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT NOT NULL,
          input_count INTEGER NOT NULL, packet_count INTEGER NOT NULL, quarantine_count INTEGER NOT NULL,
          packet_ids_json TEXT NOT NULL, quarantine_ids_json TEXT NOT NULL, error TEXT,
          UNIQUE(workspace_id,session_id,recipe_id,recipe_version,idempotency_key)
        );
        CREATE INDEX data_packet_runs_recipe ON data_packet_runs(recipe_id,recipe_version,started_at DESC);
        CREATE TABLE data_packet_instances(
          id TEXT PRIMARY KEY, run_id TEXT NOT NULL, workspace_id TEXT NOT NULL, session_id TEXT NOT NULL,
          recipe_id TEXT NOT NULL, recipe_version INTEGER NOT NULL, packet_kind TEXT NOT NULL,
          idempotency_key TEXT NOT NULL, payload_digest TEXT NOT NULL, content_hash TEXT NOT NULL,
          scope_envelope_json TEXT NOT NULL, packet_json TEXT NOT NULL, created_at TEXT NOT NULL,
          UNIQUE(workspace_id,session_id,recipe_id,recipe_version,idempotency_key)
        );
        CREATE INDEX data_packet_instances_run ON data_packet_instances(run_id,created_at);
        CREATE TABLE data_packet_lineage(id TEXT PRIMARY KEY,packet_id TEXT NOT NULL,run_id TEXT NOT NULL,lineage_json TEXT NOT NULL,content_hash TEXT NOT NULL,created_at TEXT NOT NULL);
        CREATE INDEX data_packet_lineage_packet ON data_packet_lineage(packet_id,created_at);
        CREATE TABLE data_packet_quarantine(
          id TEXT PRIMARY KEY, run_id TEXT NOT NULL, packet_id TEXT, source_record_id TEXT,
          definition_id TEXT, definition_version INTEGER, status TEXT NOT NULL, reasons_json TEXT NOT NULL,
          scope_envelope_json TEXT, payload_digest TEXT, payload_json TEXT, created_at TEXT NOT NULL,
          released_at TEXT, released_by TEXT, resolution_note TEXT
        );
        CREATE INDEX data_packet_quarantine_status ON data_packet_quarantine(status,created_at DESC);
        CREATE TABLE data_packet_change_log(id TEXT PRIMARY KEY,object_kind TEXT NOT NULL,object_id TEXT NOT NULL,version INTEGER,action TEXT NOT NULL,actor_id TEXT NOT NULL,detail_json TEXT NOT NULL,created_at TEXT NOT NULL);
      `);
      this.db.prepare('INSERT INTO data_packet_migrations(version,name,checksum,applied_at) VALUES(?,?,?,?)').run(version, name, checksum, nowIso());
    })();
    const secondVersion = 2;
    const secondName = 'packet-run-request-digest';
    const secondChecksum = crypto.createHash('sha256').update(`${secondVersion}:${secondName}`).digest('hex');
    const secondExisting = this.db.prepare('SELECT checksum FROM data_packet_migrations WHERE version=?').get(secondVersion) as { checksum: string } | undefined;
    if (secondExisting && secondExisting.checksum !== secondChecksum) throw new Error('Data-packet migration checksum mismatch.');
    if (!secondExisting) this.db.transaction(() => {
      this.db.exec("ALTER TABLE data_packet_runs ADD COLUMN request_digest TEXT NOT NULL DEFAULT '';");
      this.db.prepare('INSERT INTO data_packet_migrations(version,name,checksum,applied_at) VALUES(?,?,?,?)').run(secondVersion, secondName, secondChecksum, nowIso());
    })();
    const thirdVersion = 3;
    const thirdName = 'packet-destination-delivery-ledger';
    const thirdChecksum = crypto.createHash('sha256').update(`${thirdVersion}:${thirdName}`).digest('hex');
    const thirdExisting = this.db.prepare('SELECT checksum FROM data_packet_migrations WHERE version=?').get(thirdVersion) as { checksum: string } | undefined;
    if (thirdExisting && thirdExisting.checksum !== thirdChecksum) throw new Error('Data-packet migration checksum mismatch.');
    if (!thirdExisting) this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE data_packet_deliveries(
          id TEXT PRIMARY KEY, run_id TEXT NOT NULL, packet_id TEXT NOT NULL,
          destination_feature_id TEXT NOT NULL, destination_contract_id TEXT NOT NULL,
          destination_contract_version INTEGER NOT NULL, destination_port_id TEXT NOT NULL,
          status TEXT NOT NULL, attempted_at TEXT NOT NULL, receipt_id TEXT, error TEXT,
          UNIQUE(packet_id,destination_feature_id,destination_contract_id,destination_contract_version,destination_port_id)
        );
        CREATE INDEX data_packet_deliveries_run ON data_packet_deliveries(run_id,attempted_at DESC);
      `);
      this.db.prepare('INSERT INTO data_packet_migrations(version,name,checksum,applied_at) VALUES(?,?,?,?)').run(thirdVersion, thirdName, thirdChecksum, nowIso());
    })();
  }

  private recipeRow(row: any): StoredDataPacketRecipe {
    return {
      recipe: parseJson<DataPacketRecipe>(row.recipe_json), preview: parseJson<DataPacketRecipePreview>(row.preview_json),
      lifecycleStatus: row.status,
      ...(row.plan_json ? { plan: parseJson<CompiledDataPacketPlan>(row.plan_json) } : {}),
      createdAt: row.created_at, createdBy: row.created_by, ...(row.published_at ? { publishedAt: row.published_at } : {}),
      ...(row.supersedes_version == null ? {} : { supersedesVersion: Number(row.supersedes_version) }),
      ...(row.rollback_of_version == null ? {} : { rollbackOfVersion: Number(row.rollback_of_version) }),
    };
  }

  getRecipe(recipeId: string, version: number) {
    const row = this.db.prepare('SELECT * FROM data_packet_recipe_versions WHERE recipe_id=? AND version=?').get(recipeId, version);
    if (!row) throw notFound(`Packet recipe ${recipeId}@${version} was not found.`);
    return this.recipeRow(row);
  }

  getPublishedRecipe(recipeId: string) {
    const publication = this.db.prepare('SELECT version FROM data_packet_recipe_publications WHERE recipe_id=?').get(recipeId) as { version: number } | undefined;
    if (!publication) throw notFound(`Published packet recipe ${recipeId} was not found.`);
    return this.getRecipe(recipeId, Number(publication.version));
  }

  listRecipes(options: { recipeId?: string; status?: DataPacketRecipe['status']; limit?: number; offset?: number } = {}) {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(options.limit || 50))));
    const offset = Math.max(0, Math.floor(Number(options.offset || 0)));
    const where: string[] = []; const args: unknown[] = [];
    if (options.recipeId) { where.push('recipe_id=?'); args.push(options.recipeId); }
    if (options.status) { where.push('status=?'); args.push(options.status); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT * FROM data_packet_recipe_versions ${clause} ORDER BY recipe_id,version DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as any[];
    const total = Number((this.db.prepare(`SELECT COUNT(*) count FROM data_packet_recipe_versions ${clause}`).get(...args) as { count: number }).count);
    return { recipes: rows.map((row) => this.recipeRow(row)), page: { limit, offset, total, hasMore: offset + rows.length < total } };
  }

  createRecipeDraft(input: Omit<DataPacketRecipeInput, 'version' | 'status'> & { readonly id: string }, actorId = 'local-owner') {
    const latest = this.db.prepare('SELECT MAX(version) version FROM data_packet_recipe_versions WHERE recipe_id=?').get(input.id) as { version?: number };
    const version = Number(latest?.version || 0) + 1;
    const recipe = createDataPacketRecipe({ ...input, version, status: 'draft' });
    const preview = previewDataPacketRecipe(recipe, this.registry);
    const decision = compileDataPacketRecipe(recipe, this.registry);
    const createdAt = nowIso();
    this.db.transaction(() => {
      this.db.prepare(`INSERT INTO data_packet_recipe_versions(recipe_id,version,status,recipe_json,preview_json,plan_json,content_hash,created_at,created_by,supersedes_version) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(recipe.id, version, recipe.status, JSON.stringify(recipe), JSON.stringify(preview), decision.disposition === 'compiled' ? JSON.stringify(decision.plan) : null, recipe.contentHash, createdAt, actorId, latest?.version || null);
      this.log('recipe', recipe.id, version, 'draft_created', actorId, { preview });
    })();
    return this.getRecipe(recipe.id, version);
  }

  previewRecipe(input: DataPacketRecipeInput) {
    const recipe = createDataPacketRecipe(input);
    return { recipe, preview: previewDataPacketRecipe(recipe, this.registry), compilation: compileDataPacketRecipe(recipe, this.registry) };
  }

  publishRecipe(recipeId: string, version: number, actorId = 'local-owner') {
    const record = this.getRecipe(recipeId, version);
    if (record.lifecycleStatus === 'published' && this.getPublishedRecipe(recipeId).recipe.version === version) return record;
    if (record.lifecycleStatus !== 'draft') throw conflict('Only a draft packet recipe can be published.');
    const decision = compileDataPacketRecipe(record.recipe, this.registry);
    if (decision.disposition !== 'compiled') throw conflict(`Packet recipe is incompatible: ${decision.reasons.map((reason) => reason.code).join(', ')}.`);
    const publishedAt = nowIso();
    const published = createDataPacketRecipe({ ...record.recipe, status: 'published', contentHash: undefined });
    this.db.transaction(() => {
      const active = this.db.prepare('SELECT version FROM data_packet_recipe_publications WHERE recipe_id=?').get(recipeId) as { version: number } | undefined;
      if (active && Number(active.version) !== version) this.db.prepare("UPDATE data_packet_recipe_versions SET status='retired' WHERE recipe_id=? AND version=?").run(recipeId, active.version);
      this.db.prepare("UPDATE data_packet_recipe_versions SET status='published',recipe_json=?,preview_json=?,plan_json=?,content_hash=?,published_at=? WHERE recipe_id=? AND version=? AND status='draft'")
        .run(JSON.stringify(published), JSON.stringify(decision.preview), JSON.stringify(decision.plan), published.contentHash, publishedAt, recipeId, version);
      this.db.prepare('INSERT INTO data_packet_recipe_publications(recipe_id,version,published_at,actor_id) VALUES(?,?,?,?) ON CONFLICT(recipe_id) DO UPDATE SET version=excluded.version,published_at=excluded.published_at,actor_id=excluded.actor_id')
        .run(recipeId, version, publishedAt, actorId);
      this.log('recipe', recipeId, version, 'published', actorId, { publishedAt });
    })();
    return this.getRecipe(recipeId, version);
  }

  compareRecipeVersions(recipeId: string, leftVersion: number, rightVersion: number): DataPacketRecipeComparison {
    return compareDataPacketRecipes(this.getRecipe(recipeId, leftVersion).recipe, this.getRecipe(recipeId, rightVersion).recipe);
  }

  rollbackRecipe(recipeId: string, currentVersion: number, targetVersion: number, actorId = 'local-owner') {
    const current = this.getPublishedRecipe(recipeId);
    if (current.recipe.version !== currentVersion) throw conflict('Rollback must start from the currently published recipe version.');
    if (targetVersion >= currentVersion) throw badRequest('targetVersion must be older than currentVersion.');
    const target = this.getRecipe(recipeId, targetVersion);
    if (target.lifecycleStatus === 'draft') throw conflict('Rollback targets must be previously published recipe versions.');
    const latest = this.db.prepare('SELECT MAX(version) version FROM data_packet_recipe_versions WHERE recipe_id=?').get(recipeId) as { version: number };
    const version = Number(latest.version) + 1;
    const publishedAt = nowIso();
    const recipe = createDataPacketRecipe({ ...target.recipe, version, status: 'published', contentHash: undefined });
    const decision = compileDataPacketRecipe(recipe, this.registry);
    if (decision.disposition !== 'compiled') throw conflict('Target recipe no longer compiles against current feature contracts.');
    this.db.transaction(() => {
      this.db.prepare("UPDATE data_packet_recipe_versions SET status='retired' WHERE recipe_id=? AND version=?").run(recipeId, currentVersion);
      this.db.prepare(`INSERT INTO data_packet_recipe_versions(recipe_id,version,status,recipe_json,preview_json,plan_json,content_hash,created_at,created_by,published_at,supersedes_version,rollback_of_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(recipeId, version, 'published', JSON.stringify(recipe), JSON.stringify(decision.preview), JSON.stringify(decision.plan), recipe.contentHash, publishedAt, actorId, publishedAt, currentVersion, targetVersion);
      this.db.prepare('UPDATE data_packet_recipe_publications SET version=?,published_at=?,actor_id=? WHERE recipe_id=?').run(version, publishedAt, actorId, recipeId);
      this.log('recipe', recipeId, version, 'rollback_published', actorId, { currentVersion, targetVersion });
    })();
    return this.getRecipe(recipeId, version);
  }

  private readRun(row: any): StoredDataPacketRun {
    return {
      id: row.id, workspaceId: row.workspace_id, sessionId: row.session_id, recipeId: row.recipe_id, recipeVersion: Number(row.recipe_version),
      recipeHash: row.recipe_hash, planHash: row.plan_hash, requestDigest: row.request_digest, ...(row.filter_id ? { filterId: row.filter_id, filterVersion: Number(row.filter_version), filterHash: row.filter_hash } : {}),
      status: row.status, idempotencyKey: row.idempotency_key, actorId: row.actor_id, startedAt: row.started_at, completedAt: row.completed_at,
      inputCount: Number(row.input_count), packetCount: Number(row.packet_count), quarantineCount: Number(row.quarantine_count),
      packetIds: parseJson<string[]>(row.packet_ids_json), quarantineIds: parseJson<string[]>(row.quarantine_ids_json), ...(row.error ? { error: row.error } : {}),
    };
  }

  listRuns(options: { recipeId?: string; status?: StoredDataPacketRun['status']; limit?: number; offset?: number } = {}) {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(options.limit || 50))));
    const offset = Math.max(0, Math.floor(Number(options.offset || 0)));
    const where: string[] = [];
    const args: unknown[] = [];
    if (options.recipeId) { where.push('recipe_id=?'); args.push(options.recipeId); }
    if (options.status) { where.push('status=?'); args.push(options.status); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT * FROM data_packet_runs ${clause} ORDER BY started_at DESC,id LIMIT ? OFFSET ?`).all(...args, limit, offset) as any[];
    const total = Number((this.db.prepare(`SELECT COUNT(*) count FROM data_packet_runs ${clause}`).get(...args) as { count: number }).count);
    return { runs: rows.map((row) => this.readRun(row)), page: { limit, offset, total, hasMore: offset + rows.length < total } };
  }

  listPackets(options: { recipeId?: string; runId?: string; limit?: number; offset?: number } = {}) {
    const limit = Math.min(200, Math.max(1, Math.floor(Number(options.limit || 50))));
    const offset = Math.max(0, Math.floor(Number(options.offset || 0)));
    const where: string[] = [];
    const args: unknown[] = [];
    if (options.recipeId) { where.push('recipe_id=?'); args.push(options.recipeId); }
    if (options.runId) { where.push('run_id=?'); args.push(options.runId); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT packet_json FROM data_packet_instances ${clause} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`).all(...args, limit, offset) as Array<{ packet_json: string }>;
    const total = Number((this.db.prepare(`SELECT COUNT(*) count FROM data_packet_instances ${clause}`).get(...args) as { count: number }).count);
    return { packets: rows.map((row) => parseJson<GovernedDataPacketInstance>(row.packet_json)), page: { limit, offset, total, hasMore: offset + rows.length < total } };
  }

  getRun(runId: string): DataPacketRunResult {
    const row = this.db.prepare('SELECT * FROM data_packet_runs WHERE id=?').get(runId);
    if (!row) throw notFound(`Packet run ${runId} was not found.`);
    const run = this.readRun(row);
    const packets = (this.db.prepare('SELECT packet_json FROM data_packet_instances WHERE run_id=? ORDER BY created_at,id').all(runId) as Array<{ packet_json: string }>).map((entry) => parseJson<GovernedDataPacketInstance>(entry.packet_json));
    const lineage = (this.db.prepare('SELECT lineage_json FROM data_packet_lineage WHERE run_id=? ORDER BY created_at,id').all(runId) as Array<{ lineage_json: string }>).map((entry) => parseJson<DataLineageRecord>(entry.lineage_json));
    const quarantine = this.listQuarantine({ runId, limit: 500 }).records;
    return { run, packets, lineage, quarantine, replayed: false };
  }

  private existingRun(input: ExecuteDataPacketRecipeInput, version: number, requestDigest: string) {
    const existing = this.db.prepare('SELECT id,request_digest FROM data_packet_runs WHERE workspace_id=? AND session_id=? AND recipe_id=? AND recipe_version=? AND idempotency_key=?')
      .get(input.workspaceId, input.sessionId, input.recipeId, version, input.idempotencyKey) as { id: string; request_digest: string } | undefined;
    if (existing && existing.request_digest !== requestDigest) throw conflict('The idempotency key was already used with a different packet-run request.');
    return existing;
  }

  async executeRecipe(input: ExecuteDataPacketRecipeInput): Promise<DataPacketRunResult> {
    const recipeRecord = input.recipeVersion ? this.getRecipe(input.recipeId, input.recipeVersion) : this.getPublishedRecipe(input.recipeId);
    if (recipeRecord.lifecycleStatus !== 'published') throw conflict('Only a published packet recipe can execute.');
    if (!input.workspaceId?.trim() || !input.sessionId?.trim() || !input.actorId?.trim() || !input.idempotencyKey?.trim()) throw badRequest('workspaceId, sessionId, actorId, and idempotencyKey are required.');
    if (!input.packetKind?.trim()) throw badRequest('packetKind is required.');
    if (!Array.isArray(input.grantedPermissionScopes)) throw badRequest('grantedPermissionScopes must be an array.');
    if (!Array.isArray(input.records)) throw badRequest('records must be an array.');
    if (!input.records.every((record) => record && typeof record === 'object' && Number.isInteger(record.sourceIndex) && Array.isArray(record.evidenceReferences) && Array.isArray(record.provenance))) throw badRequest('Each source record requires a sourceIndex, evidenceReferences array, and provenance array.');
    if (!input.records.length) throw badRequest('At least one source record is required.');
    const requestDigest = packetRunRequestDigest(input, recipeRecord.recipe.version);
    const existing = this.existingRun(input, recipeRecord.recipe.version, requestDigest);
    if (existing) return { ...this.getRun(existing.id), replayed: true };
    const decision = compileDataPacketRecipe(recipeRecord.recipe, this.registry);
    if (decision.disposition !== 'compiled') throw conflict('Published recipe could not be compiled against current contracts.');
    const missingScopes = decision.plan.requiredPermissionScopes.filter((scope) => !new Set(input.grantedPermissionScopes).has(scope));
    if (missingScopes.length) throw forbidden(`Missing packet execution permission scope(s): ${missingScopes.join(', ')}.`);
    const timestamp = input.now || nowIso();
    if (!finiteTimestamp(timestamp)) throw badRequest('now must be an ISO-compatible timestamp.');
    const scopeDecision = decideServerDataScope(input.scope, { knownFeatureIds: this.registry.knownFeatureIds(), approvedAt: timestamp });
    const runId = `packet-run:${dataPlaneDigest({ workspaceId: input.workspaceId, sessionId: input.sessionId, recipeId: input.recipeId, recipeVersion: recipeRecord.recipe.version, idempotencyKey: input.idempotencyKey })}`;
    const quarantines: Array<{ record: DataFlowQuarantineRecord; payload?: DataPlaneJsonValue; envelope?: ServerDataScopeEnvelope }> = [];
    const quarantine = (reasons: readonly DataQuarantineReason[], source?: DataPacketInputRecord, payload?: DataPlaneJsonValue, envelope?: ServerDataScopeEnvelope, packetId?: string) => {
      const record = createDataFlowQuarantineRecord({ createdAt: timestamp, status: 'pending', runId, ...(source?.sourceRecordId ? { sourceRecordId: source.sourceRecordId } : {}), ...(packetId ? { packetId } : {}), definitionId: recipeRecord.recipe.id, definitionVersion: recipeRecord.recipe.version, ...(envelope ? { scopeEnvelope: envelope } : {}), reasons, ...(typeof payload === 'undefined' ? {} : { payloadDigest: recordDigest(payload) }) });
      quarantines.push({ record, ...(typeof payload === 'undefined' ? {} : { payload }), ...(envelope ? { envelope } : {}) });
    };
    if (scopeDecision.disposition === 'quarantined') quarantine(scopeDecision.reasons);
    const envelope = scopeDecision.disposition === 'accepted' ? scopeDecision.envelope : undefined;
    if (envelope) {
      const sourceRef = recipeRecord.recipe.sources[0]!;
      const scopeReasons: DataQuarantineReason[] = [];
      if (envelope.workspaceId !== input.workspaceId || envelope.sessionId !== input.sessionId) scopeReasons.push({ code: 'scope_identity_mismatch', message: 'Scope workspace/session does not match the packet run.', severity: 'error' });
      if (envelope.sourceFeatureId !== sourceRef.featureId || envelope.sourcePortId !== sourceRef.portId) scopeReasons.push({ code: 'scope_source_mismatch', message: 'Scope source does not match the recipe source port.', severity: 'error' });
      if (envelope.packetSchema.id !== recipeRecord.recipe.outputSchema.id || envelope.packetSchema.version !== recipeRecord.recipe.outputSchema.version) scopeReasons.push({ code: 'scope_schema_mismatch', message: 'Scope packet schema does not match the frozen recipe output schema.', severity: 'error' });
      if (sensitivityRank(envelope.sensitivity) < sensitivityRank(recipeRecord.recipe.sensitivity)) scopeReasons.push({ code: 'sensitivity_downgrade', message: 'Scope sensitivity cannot be lower than the recipe sensitivity.', severity: 'error' });
      if (envelope.retention !== recipeRecord.recipe.retention) scopeReasons.push({ code: 'retention_mismatch', message: 'Scope retention must match the frozen recipe retention.', severity: 'error' });
      const allowed = new Set(envelope.allowedConsumerFeatureIds);
      recipeRecord.recipe.allowedDestinationFeatureIds.forEach((featureId) => { if (!allowed.has(featureId)) scopeReasons.push({ code: 'destination_scope_denied', message: `Scope does not permit destination ${featureId}.`, severity: 'error' }); });
      if (scopeReasons.length) quarantine(scopeReasons, undefined, undefined, envelope);
    }
    const acceptedRecords: DataPacketInputRecord[] = [];
    for (const source of input.records) {
      const reasons: DataQuarantineReason[] = [];
      const sourcePort = recipeRecord.recipe.sources[source.sourceIndex];
      if (!sourcePort) reasons.push({ code: 'source_index_invalid', message: `Source index ${source.sourceIndex} is not declared by the recipe.`, path: 'sourceIndex', severity: 'error' });
      if (!source.sourceRecordId?.trim()) reasons.push({ code: 'source_record_id_missing', message: 'sourceRecordId is required.', path: 'sourceRecordId', severity: 'error' });
      if (!finiteTimestamp(source.observedAt)) reasons.push({ code: 'source_timestamp_invalid', message: 'observedAt must be an ISO-compatible timestamp.', path: 'observedAt', severity: 'error' });
      else if (new Date(timestamp).getTime() - new Date(source.observedAt).getTime() > recipeRecord.recipe.freshness.maxSourceAgeMs) reasons.push({ code: 'source_stale', message: 'Source record exceeds the recipe freshness window.', path: 'observedAt', severity: 'error' });
      else if (new Date(source.observedAt).getTime() - new Date(timestamp).getTime() > MAX_CLOCK_SKEW_MS) reasons.push({ code: 'source_timestamp_future', message: 'Source record timestamp exceeds the allowed clock skew.', path: 'observedAt', severity: 'error' });
      if (source.provenance.length < recipeRecord.recipe.provenanceRequirements.minimumRecords) reasons.push({ code: 'provenance_insufficient', message: 'Source record does not meet the minimum provenance count.', path: 'provenance', severity: 'error' });
      source.provenance.forEach((entry, index) => {
        if (!recipeRecord.recipe.provenanceRequirements.allowedMethods.includes(entry.method)) reasons.push({ code: 'provenance_method_denied', message: `Provenance method ${entry.method} is not allowed.`, path: `provenance.${index}.method`, severity: 'error' });
        if ((entry.confidence ?? 0) < recipeRecord.recipe.provenanceRequirements.minimumConfidence) reasons.push({ code: 'provenance_confidence_low', message: 'Provenance confidence is below the recipe threshold.', path: `provenance.${index}.confidence`, severity: 'error' });
        if (sourcePort && (entry.sourceFeatureId !== sourcePort.featureId || entry.sourcePortId !== sourcePort.portId)) reasons.push({ code: 'provenance_source_mismatch', message: 'Provenance source must match the source port selected by sourceIndex.', path: `provenance.${index}`, severity: 'error' });
        if (recipeRecord.recipe.provenanceRequirements.requireSourceRecordIds && entry.sourceRecordId !== source.sourceRecordId) reasons.push({ code: 'provenance_record_mismatch', message: 'Provenance sourceRecordId must match the input source record.', path: `provenance.${index}.sourceRecordId`, severity: 'error' });
        if (!finiteTimestamp(entry.capturedAt)) reasons.push({ code: 'provenance_timestamp_invalid', message: 'Provenance capturedAt must be an ISO-compatible timestamp.', path: `provenance.${index}.capturedAt`, severity: 'error' });
        else if (new Date(entry.capturedAt).getTime() - new Date(timestamp).getTime() > MAX_CLOCK_SKEW_MS) reasons.push({ code: 'provenance_timestamp_future', message: 'Provenance timestamp exceeds the allowed clock skew.', path: `provenance.${index}.capturedAt`, severity: 'error' });
      });
      if (recipeRecord.recipe.provenanceRequirements.requireEvidenceReferences && !source.evidenceReferences.length) reasons.push({ code: 'evidence_reference_missing', message: 'At least one evidence reference is required.', path: 'evidenceReferences', severity: 'error' });
      if (reasons.length) quarantine(reasons, source, source.payload, envelope);
      else acceptedRecords.push(source);
    }
    const selectedRecords = acceptedRecords.filter((source) => recipeRecord.recipe.sourceSelectors
      .filter((selector) => selector.sourceIndex === source.sourceIndex)
      .every((selector) => selectorMatches(selector, source)));
    let compiledFilter: ReturnType<typeof compileDataFilter> | undefined;
    if (recipeRecord.recipe.filter) {
      if (!input.filterDefinition) quarantine([{ code: 'filter_definition_missing', message: 'The frozen recipe references a filter but no exact filter definition was supplied.', path: 'filterDefinition', severity: 'error' }], undefined, undefined, envelope);
      else {
        const definition = createDataFilterDefinition(input.filterDefinition);
        if (definition.id !== recipeRecord.recipe.filter.id || definition.version !== recipeRecord.recipe.filter.version) quarantine([{ code: 'filter_version_mismatch', message: 'Supplied filter does not match the frozen recipe filter version.', path: 'filterDefinition', severity: 'error' }], undefined, undefined, envelope);
        else compiledFilter = compileDataFilter(definition);
      }
    }
    const filteredRecords: DataPacketInputRecord[] = [];
    for (const source of selectedRecords) {
      if (!compiledFilter) { if (!recipeRecord.recipe.filter) filteredRecords.push(source); continue; }
      const payload = source.payload && typeof source.payload === 'object' && !Array.isArray(source.payload) ? source.payload as JsonObject : { value: source.payload };
      const filterDecision = await evaluateDataFilter(compiledFilter, payload);
      if (filterDecision.disposition === 'matched') filteredRecords.push(source);
      else quarantine([{ code: filterDecision.disposition === 'rejected' ? 'filter_rejected' : 'filter_quarantined', message: filterDecision.explanations.map((entry) => entry.message).join(' '), severity: 'error' }], source, source.payload, envelope);
    }
    const packets: GovernedDataPacketInstance[] = [];
    const lineages: DataLineageRecord[] = [];
    const seenPayloads = new Set<string>();
    if (envelope && !quarantines.some((entry) => !entry.record.sourceRecordId)) {
      for (const candidate of buildCandidates(recipeRecord.recipe, filteredRecords)) {
        try {
          const transformed = applyRecipe(recipeRecord.recipe, candidate, timestamp);
          const payloadDigest = `payload:${dataPlaneDigest(transformed.payload)}`;
          const sourceSetDigest = dataPlaneDigest(candidate.records.map((source) => `${source.sourceIndex}:${source.sourceRecordId}`).sort());
          const deduplicate = recipeRecord.recipe.transforms.some((transform) => transform.operation === 'deduplicate');
          if (deduplicate && seenPayloads.has(payloadDigest)) {
            quarantine([{ code: 'duplicate_payload_deduplicated', message: 'A deterministic deduplication transform suppressed a duplicate output payload.', path: '$', severity: 'warning' }], candidate.records[0], transformed.payload, envelope);
            continue;
          }
          if (deduplicate) seenPayloads.add(payloadDigest);
          const validationIssues = schemaIssues(recipeRecord.recipe.outputSchema.schema, transformed.payload);
          const packetIdempotency = `${input.idempotencyKey}:${payloadDigest}:${sourceSetDigest}`;
          const packetId = `packet:${dataPlaneDigest({ runId, packetIdempotency })}`;
          if (validationIssues.length) { quarantine(validationIssues, candidate.records[0], transformed.payload, envelope, packetId); continue; }
          const sourceRecords: DataPacketSourceRecordReference[] = candidate.records.map((source) => {
            const sourceRef = recipeRecord.recipe.sources[source.sourceIndex]!;
            return { sourceIndex: source.sourceIndex, sourceFeatureId: sourceRef.featureId, sourcePortId: sourceRef.portId, sourceRecordId: source.sourceRecordId, contentHash: recordDigest(source.payload), observedAt: source.observedAt };
          });
          const provenance = candidate.records.flatMap((source) => source.provenance);
          const confidence = provenance.length ? provenance.reduce((sum, entry) => sum + (entry.confidence ?? 0), 0) / provenance.length : 0;
          const selectorLineage: DataPacketTransformationLineageStep[] = candidate.records.flatMap((source) => recipeRecord.recipe.sourceSelectors
            .filter((selector) => selector.sourceIndex === source.sourceIndex)
            .map((selector) => ({
              stepId: `selector:${selector.id}:${source.sourceRecordId}`,
              kind: 'selector' as const,
              inputDigest: recordDigest(source.payload),
              outputDigest: recordDigest(source.payload),
              recordedAt: timestamp,
              explanation: `Source ${source.sourceRecordId} matched selector ${selector.id}.`,
            })));
          const filterLineage: DataPacketTransformationLineageStep[] = !compiledFilter ? [] : candidate.records.map((source) => ({
            stepId: `filter:${compiledFilter!.id}@${compiledFilter!.version}:${source.sourceRecordId}`,
            kind: 'filter' as const,
            definitionId: compiledFilter!.id,
            definitionVersion: compiledFilter!.version,
            inputDigest: recordDigest(source.payload),
            outputDigest: recordDigest(source.payload),
            recordedAt: timestamp,
            explanation: `Source ${source.sourceRecordId} matched the frozen filter definition.`,
          }));
          const joinLineage: DataPacketTransformationLineageStep[] = recipeRecord.recipe.joins.map((join) => ({
            stepId: `join:${join.id}`,
            kind: 'join' as const,
            inputDigest: recordDigest(candidate.records.map((source) => ({ sourceRecordId: source.sourceRecordId, payload: source.payload }))),
            outputDigest: recordDigest(candidate.context),
            recordedAt: timestamp,
            explanation: `${join.kind} join ${join.sourceIndex}.${join.sourcePath} → ${join.targetIndex}.${join.targetPath}; maximum ${join.maxMatches} match(es).`,
          }));
          const validationLineage: DataPacketTransformationLineageStep = {
            stepId: `validate:${recipeRecord.recipe.outputSchema.id}@${recipeRecord.recipe.outputSchema.version}`,
            kind: 'validate',
            definitionId: recipeRecord.recipe.outputSchema.id,
            definitionVersion: recipeRecord.recipe.outputSchema.version,
            inputDigest: payloadDigest,
            outputDigest: payloadDigest,
            recordedAt: timestamp,
            explanation: 'Payload passed the frozen output-schema validation.',
          };
          const deliveryLineage: DataPacketTransformationLineageStep[] = recipeRecord.recipe.destinations.map((destination) => ({
            stepId: `deliver:${destination.featureId}:${destination.contractId}@${destination.contractVersion}:${destination.portId}`,
            kind: 'deliver' as const,
            definitionId: destination.contractId,
            definitionVersion: destination.contractVersion,
            inputDigest: payloadDigest,
            outputDigest: payloadDigest,
            recordedAt: timestamp,
            explanation: `Destination binding created for ${destination.featureId}/${destination.portId}; delivery remains pending.`,
          }));
          const packetBuildLineage = [...selectorLineage, ...filterLineage, ...joinLineage, ...transformed.lineage, validationLineage];
          const executionLineage = [...packetBuildLineage, ...deliveryLineage];
          const packet = createGovernedDataPacketInstance({
            id: packetId, packetKind: input.packetKind, recipe: { id: recipeRecord.recipe.id, version: recipeRecord.recipe.version, contentHash: recipeRecord.recipe.contentHash },
            runId, workspaceId: input.workspaceId, sessionId: input.sessionId, scopeEnvelopeId: envelope.envelopeId, sourceRecords,
            evidenceReferences: unique(candidate.records.flatMap((source) => source.evidenceReferences)), transformationLineage: executionLineage,
            schemaValidation: { valid: true, schema: recipeRecord.recipe.outputSchema, checkedAt: timestamp, issues: [] }, provenance,
            confidence, sensitivity: envelope.sensitivity, retention: envelope.retention, generatedAt: timestamp,
            freshnessDeadline: new Date(new Date(timestamp).getTime() + recipeRecord.recipe.freshness.packetTtlMs).toISOString(),
            destinationBindings: recipeRecord.recipe.destinations.map((destination) => ({ ...destination, deliveryStatus: 'pending' as const })),
            payload: transformed.payload, payloadDigest, idempotencyKey: packetIdempotency,
          });
          const firstOperationId = packetBuildLineage[0] ? `operation:${packetBuildLineage[0].stepId}` : packet.id;
          const edges: DataLineageEdge[] = [
            ...sourceRecords.map((source, index) => ({ id: `lineage-edge:${packet.id}:source:${index}`, kind: 'emitted_by' as const, from: `source-record:${source.sourceRecordId}`, to: firstOperationId, recordedAt: timestamp, explanation: `${source.sourceFeatureId}/${source.sourcePortId}` })),
            ...packetBuildLineage.slice(1).map((step, index) => ({ id: `lineage-edge:${packet.id}:step:${index}`, kind: step.kind === 'filter' || step.kind === 'selector' ? 'filtered_by' as const : step.kind === 'join' ? 'joined_with' as const : 'transformed_by' as const, from: `operation:${packetBuildLineage[index]!.stepId}`, to: `operation:${step.stepId}`, definitionId: step.definitionId, definitionVersion: step.definitionVersion, recordedAt: timestamp, explanation: step.explanation })),
            ...(packetBuildLineage.length ? [{ id: `lineage-edge:${packet.id}:materialized`, kind: 'transformed_by' as const, from: `operation:${packetBuildLineage[packetBuildLineage.length - 1]!.stepId}`, to: packet.id, recordedAt: timestamp, explanation: 'The governed packet was materialized after the recorded execution chain.' }] : []),
            ...packet.destinationBindings.map((destination, index) => ({ id: `lineage-edge:${packet.id}:destination:${index}`, kind: 'bound_to' as const, from: packet.id, to: `feature-port:${destination.featureId}:${destination.portId}`, recordedAt: timestamp, explanation: 'Destination binding exists; delivery has not yet been attempted.' })),
          ];
          const lineage = createDataLineageRecord({ id: `lineage:${dataPlaneDigest({ packetId: packet.id, edges })}`, packetInstanceId: packet.id, scopeEnvelopeId: envelope.envelopeId, recordedAt: timestamp, edges });
          packets.push(packet); lineages.push(lineage);
        } catch (error) {
          quarantine([{ code: String((error as { reasonCode?: unknown }).reasonCode || 'packet_transform_failed'), message: error instanceof Error ? error.message : String(error), path: String((error as { reasonPath?: unknown }).reasonPath || ''), severity: 'error' }], candidate.records[0], asJsonValue(candidate.context), envelope);
        }
      }
    }
    const deliveryLedger: Array<{ packetId: string; destination: GovernedDataPacketInstance['destinationBindings'][number]; result: DataPacketDeliveryResult }> = [];
    const deliveredPackets: GovernedDataPacketInstance[] = [];
    const deliveredLineages: DataLineageRecord[] = [];
    for (const packet of packets) {
      const destinationBindings: Array<GovernedDataPacketInstance['destinationBindings'][number]> = [];
      const deliveryEdges: DataLineageEdge[] = [];
      for (const destination of packet.destinationBindings) {
        let result: DataPacketDeliveryResult = { status: 'pending', attemptedAt: nowIso() };
        if (this.destinationDispatcher) {
          try {
            result = await this.destinationDispatcher({ packet, destination, actorId: input.actorId });
          } catch (error) {
            result = { status: 'failed', attemptedAt: nowIso(), error: error instanceof Error ? error.message : String(error) };
          }
        }
        destinationBindings.push({ ...destination, deliveryStatus: result.status });
        deliveryLedger.push({ packetId: packet.id, destination, result });
        if (result.status === 'delivered') {
          deliveryEdges.push({
            id: `lineage-edge:${packet.id}:delivered:${destination.featureId}:${destination.portId}`,
            kind: 'delivered_to',
            from: packet.id,
            to: `feature-port:${destination.featureId}:${destination.portId}`,
            definitionId: destination.contractId,
            definitionVersion: destination.contractVersion,
            recordedAt: result.attemptedAt,
            explanation: result.receiptId ? `Delivered with receipt ${result.receiptId}.` : 'Destination adapter confirmed delivery.',
          });
        }
      }
      const deliveredPacket = createGovernedDataPacketInstance({ ...packet, destinationBindings, contentHash: undefined });
      deliveredPackets.push(deliveredPacket);
      const original = lineages.find((lineage) => lineage.packetInstanceId === packet.id);
      if (original) deliveredLineages.push(createDataLineageRecord({ ...original, edges: [...original.edges, ...deliveryEdges], contentHash: undefined }));
    }
    const hasDeliveryFailure = deliveredPackets.some((packet) => packet.destinationBindings.some((binding) => binding.deliveryStatus === 'failed' || binding.deliveryStatus === 'quarantined'));
    const status: StoredDataPacketRun['status'] = hasDeliveryFailure ? 'failed' : deliveredPackets.length && quarantines.length ? 'partially_quarantined' : deliveredPackets.length ? 'completed' : 'quarantined';
    const run: StoredDataPacketRun = { id: runId, workspaceId: input.workspaceId, sessionId: input.sessionId, recipeId: recipeRecord.recipe.id, recipeVersion: recipeRecord.recipe.version, recipeHash: recipeRecord.recipe.contentHash, planHash: decision.plan.contentHash, requestDigest, ...(compiledFilter ? { filterId: compiledFilter.id, filterVersion: compiledFilter.version, filterHash: compiledFilter.contentHash } : {}), status, idempotencyKey: input.idempotencyKey, actorId: input.actorId, startedAt: timestamp, completedAt: nowIso(), inputCount: input.records.length, packetCount: deliveredPackets.length, quarantineCount: quarantines.length, packetIds: deliveredPackets.map((packet) => packet.id), quarantineIds: quarantines.map((entry) => entry.record.id) };
    try {
      this.db.transaction(() => {
        this.db.prepare(`INSERT INTO data_packet_runs(id,workspace_id,session_id,recipe_id,recipe_version,recipe_hash,plan_hash,request_digest,filter_id,filter_version,filter_hash,status,idempotency_key,actor_id,started_at,completed_at,input_count,packet_count,quarantine_count,packet_ids_json,quarantine_ids_json,error) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(run.id, run.workspaceId, run.sessionId, run.recipeId, run.recipeVersion, run.recipeHash, run.planHash, run.requestDigest, run.filterId || null, run.filterVersion || null, run.filterHash || null, run.status, run.idempotencyKey, run.actorId, run.startedAt, run.completedAt, run.inputCount, run.packetCount, run.quarantineCount, JSON.stringify(run.packetIds), JSON.stringify(run.quarantineIds), null);
        deliveredPackets.forEach((packet) => this.db.prepare(`INSERT INTO data_packet_instances(id,run_id,workspace_id,session_id,recipe_id,recipe_version,packet_kind,idempotency_key,payload_digest,content_hash,scope_envelope_json,packet_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(packet.id, run.id, packet.workspaceId, packet.sessionId, packet.recipe.id, packet.recipe.version, packet.packetKind, packet.idempotencyKey, packet.payloadDigest, packet.contentHash, JSON.stringify(envelope), JSON.stringify(packet), packet.generatedAt));
        deliveredLineages.forEach((lineage) => this.db.prepare('INSERT INTO data_packet_lineage(id,packet_id,run_id,lineage_json,content_hash,created_at) VALUES(?,?,?,?,?,?)').run(lineage.id, lineage.packetInstanceId, run.id, JSON.stringify(lineage), lineage.contentHash, lineage.recordedAt));
        deliveryLedger.forEach(({ packetId, destination, result }) => this.db.prepare(`INSERT INTO data_packet_deliveries(id,run_id,packet_id,destination_feature_id,destination_contract_id,destination_contract_version,destination_port_id,status,attempted_at,receipt_id,error) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
          `delivery:${dataPlaneDigest({ packetId, destination })}`, run.id, packetId, destination.featureId, destination.contractId, destination.contractVersion, destination.portId, result.status, result.attemptedAt, result.receiptId || null, result.error || null,
        ));
        quarantines.forEach(({ record, payload, envelope: recordEnvelope }) => this.db.prepare(`INSERT INTO data_packet_quarantine(id,run_id,packet_id,source_record_id,definition_id,definition_version,status,reasons_json,scope_envelope_json,payload_digest,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(record.id, run.id, record.packetId || null, record.sourceRecordId || null, record.definitionId || null, record.definitionVersion || null, record.status, JSON.stringify(record.reasons), recordEnvelope ? JSON.stringify(recordEnvelope) : null, record.payloadDigest || null, typeof payload === 'undefined' ? null : JSON.stringify(payload), record.createdAt));
        this.log('run', run.id, undefined, 'completed', input.actorId, { status, packetCount: deliveredPackets.length, quarantineCount: quarantines.length, deliveryStatusCounts: Object.fromEntries(['pending', 'delivered', 'failed', 'quarantined'].map((deliveryStatus) => [deliveryStatus, deliveryLedger.filter((entry) => entry.result.status === deliveryStatus).length])) });
      })();
    } catch (error) {
      if (String((error as { code?: unknown }).code).includes('SQLITE_CONSTRAINT')) {
        const replay = this.existingRun(input, recipeRecord.recipe.version, requestDigest);
        if (replay) return { ...this.getRun(replay.id), replayed: true };
      }
      throw error;
    }
    return { run, packets: deliveredPackets, lineage: deliveredLineages, quarantine: quarantines.map((entry) => entry.record), replayed: false };
  }

  listDeliveries(options: { runId?: string; packetId?: string; limit?: number; offset?: number } = {}) {
    const limit = Math.min(500, Math.max(1, Math.floor(Number(options.limit || 100))));
    const offset = Math.max(0, Math.floor(Number(options.offset || 0)));
    const where: string[] = []; const args: unknown[] = [];
    if (options.runId) { where.push('run_id=?'); args.push(options.runId); }
    if (options.packetId) { where.push('packet_id=?'); args.push(options.packetId); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const records = this.db.prepare(`SELECT * FROM data_packet_deliveries ${clause} ORDER BY attempted_at DESC,id LIMIT ? OFFSET ?`).all(...args, limit, offset) as Array<Record<string, unknown>>;
    const total = Number((this.db.prepare(`SELECT COUNT(*) count FROM data_packet_deliveries ${clause}`).get(...args) as { count: number }).count);
    return { records, page: { limit, offset, total, hasMore: offset + records.length < total } };
  }

  getPacket(packetId: string) {
    const row = this.db.prepare('SELECT packet_json FROM data_packet_instances WHERE id=?').get(packetId) as { packet_json: string } | undefined;
    if (!row) throw notFound(`Packet ${packetId} was not found.`);
    const packet = parseJson<GovernedDataPacketInstance>(row.packet_json);
    const lineage = (this.db.prepare('SELECT lineage_json FROM data_packet_lineage WHERE packet_id=? ORDER BY created_at').all(packetId) as Array<{ lineage_json: string }>).map((entry) => parseJson<DataLineageRecord>(entry.lineage_json));
    return { packet, lineage };
  }

  listQuarantine(options: { status?: DataFlowQuarantineRecord['status']; runId?: string; limit?: number; offset?: number } = {}) {
    const limit = Math.min(500, Math.max(1, Math.floor(Number(options.limit || 100)))); const offset = Math.max(0, Math.floor(Number(options.offset || 0)));
    const where: string[] = []; const args: unknown[] = [];
    if (options.status) { where.push('status=?'); args.push(options.status); } if (options.runId) { where.push('run_id=?'); args.push(options.runId); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT * FROM data_packet_quarantine ${clause} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`).all(...args, limit, offset) as any[];
    const total = Number((this.db.prepare(`SELECT COUNT(*) count FROM data_packet_quarantine ${clause}`).get(...args) as { count: number }).count);
    const records = rows.map((row) => createDataFlowQuarantineRecord({ id: row.id, createdAt: row.created_at, status: row.status, ...(row.packet_id ? { packetId: row.packet_id } : {}), ...(row.run_id ? { runId: row.run_id } : {}), ...(row.source_record_id ? { sourceRecordId: row.source_record_id } : {}), ...(row.definition_id ? { definitionId: row.definition_id, definitionVersion: Number(row.definition_version) } : {}), ...(row.scope_envelope_json ? { scopeEnvelope: parseJson<ServerDataScopeEnvelope>(row.scope_envelope_json) } : {}), reasons: parseJson<DataQuarantineReason[]>(row.reasons_json), ...(row.payload_digest ? { payloadDigest: row.payload_digest } : {}) }));
    return { records, page: { limit, offset, total, hasMore: offset + rows.length < total } };
  }

  resolveQuarantine(id: string, action: 'released' | 'discarded', actorId: string, note: string) {
    if (action !== 'released' && action !== 'discarded') throw badRequest('action must be released or discarded.');
    if (!actorId?.trim() || !note?.trim()) throw badRequest('actorId and a resolution note are required.');
    const current = this.db.prepare('SELECT status FROM data_packet_quarantine WHERE id=?').get(id) as { status: string } | undefined;
    if (!current) throw notFound(`Quarantine record ${id} was not found.`);
    if (current.status !== 'pending') throw conflict('Only pending quarantine records can be resolved.');
    const resolvedAt = nowIso();
    this.db.transaction(() => {
      this.db.prepare('UPDATE data_packet_quarantine SET status=?,released_at=?,released_by=?,resolution_note=? WHERE id=? AND status=\'pending\'').run(action, resolvedAt, actorId, note, id);
      this.log('quarantine', id, undefined, action, actorId, { note, resolvedAt });
    })();
    return this.listQuarantine({ limit: 500 }).records.find((record) => record.id === id);
  }

  private log(kind: string, id: string, version: number | undefined, action: string, actorId: string, detail: unknown) {
    this.db.prepare('INSERT INTO data_packet_change_log(id,object_kind,object_id,version,action,actor_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?,?)').run(`packet-change:${crypto.randomUUID()}`, kind, id, version ?? null, action, actorId, JSON.stringify(detail ?? null), nowIso());
  }
}

let singleton: DataPacketStore | undefined;
export function createCanonicalDataPacketDestinationDispatcher(memoryStore: Pick<IntelRuntimeStore, 'ingestWorldMemoryPacket'> = getIntelRuntimeStore()): DataPacketDestinationDispatcher {
  return async ({ packet, destination, actorId }) => {
  if (destination.featureId !== 'unified-memory' || destination.portId !== 'ingest') {
    return { status: 'pending', attemptedAt: nowIso() };
  }
  const payloadObject = packet.payload && typeof packet.payload === 'object' && !Array.isArray(packet.payload)
    ? packet.payload as Record<string, unknown>
    : {};
  const text = typeof packet.payload === 'string' ? packet.payload : JSON.stringify(packet.payload, null, 2);
  const title = [payloadObject.title, payloadObject.label, payloadObject.name]
    .find((value) => typeof value === 'string' && value.trim()) as string | undefined;
  const receipt = memoryStore.ingestWorldMemoryPacket({
    // Replay under the same scope and exact inputs reuses its receipt. Identical
    // output from a different source or scope must retain its own provenance.
    id: `wm_packet_${dataPlaneDigest({
      recipe:packet.recipe, payloadDigest:packet.payloadDigest, destination,
      scope:packet.scopeEnvelopeId,
      inputs:packet.sourceRecords.map(source=>dataPlaneDigest(source)).sort(),
    })}`,
    title: title?.trim() || `${packet.packetKind} packet from ${packet.sourceRecords[0]?.sourceFeatureId || 'app data'}`,
    sourceApp: packet.sourceRecords[0]?.sourceFeatureId || 'data-packet-runtime',
    sourceKind: 'app_data',
    scopeKey: `${packet.workspaceId}:${packet.sessionId}`,
    datasetId: `packet-recipe:${packet.recipe.id}@${packet.recipe.version}`,
    sensitivity: packet.sensitivity,
    text,
    tags: ['governed-packet', packet.packetKind, `recipe:${packet.recipe.id}`],
    metadata: {
      packetId: packet.id,
      runId: packet.runId,
      recipe: packet.recipe,
      payloadDigest: packet.payloadDigest,
      evidenceReferences: packet.evidenceReferences,
      sourceRecords: packet.sourceRecords,
      destination,
      confidence: packet.confidence,
      actorId,
    },
    policy: {
      scope: packet.scopeEnvelopeId,
      sensitivity: packet.sensitivity,
      retention: packet.retention,
      allowedApplications: Array.from(new Set([...packet.destinationBindings.map((binding) => binding.featureId), 'neural-map'])),
      // F-028: the same floor as the shared app-data adapter: saved app data stays local by
      // default (F-066), and restricted data is never exported or given to any model.
      exportPolicy: packet.sensitivity === 'restricted' ? 'prohibited' : packet.sensitivity === 'public' ? 'allowed' : 'restricted',
      modelProcessing: packet.sensitivity === 'restricted' ? 'prohibited' : packet.sensitivity === 'public' ? 'allowed' : 'local_only',
      piiClassification: 'unknown',
    },
    createdAt: packet.generatedAt,
  });
  return { status: 'delivered', attemptedAt: nowIso(), receiptId: receipt.source.id };
  };
}

export function getDataPacketStore() { singleton ||= new DataPacketStore(undefined, featureDataRegistry, createCanonicalDataPacketDestinationDispatcher()); return singleton; }
