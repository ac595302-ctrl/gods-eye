import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { godsEyeDataDirectory } from "../../../server/dataDirectory";
import { takeWriteLockFirst } from "./writeTransactions";

export type WorkspaceRunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type WorkspaceArtifactInput = {
  id?: string;
  ownerId?: string;
  appId: string;
  kind: string;
  title: string;
  summary?: string;
  tags?: string[];
  sourceRefs?: unknown[];
  sensitivity?: string;
  payload?: unknown;
  expiresAt?: string | null;
};

export type WorkspaceRunInput = {
  id?: string;
  ownerId?: string;
  appId: string;
  trigger?: string;
  title: string;
  status?: WorkspaceRunStatus;
  inputArtifactIds?: string[];
  outputArtifactIds?: string[];
  logs?: unknown[];
  metrics?: Record<string, unknown>;
  startedAt?: string | null;
  finishedAt?: string | null;
};

type WorkspaceDb = Database.Database;

const OWNER = "local-owner";
const DATA_DIR = godsEyeDataDirectory();
const DB_PATH = process.env.GODS_EYE_WORKSPACE_DB || path.join(DATA_DIR, "workspace.sqlite");
const NON_RESTORABLE_BACKUP_TABLES = new Set([
  "workspace_api_tokens",
  "workspace_vault_secrets",
  "workspace_webhooks",
]);
let db: WorkspaceDb | null = null;

function nowIso() {
  return new Date().toISOString();
}

function id(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

function json(value: unknown) {
  return JSON.stringify(value ?? null);
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToArtifact(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    appId: row.app_id,
    kind: row.kind,
    title: row.title,
    summary: row.summary || "",
    tags: parseJson<string[]>(row.tags_json, []),
    sourceRefs: parseJson<unknown[]>(row.source_refs_json, []),
    sensitivity: row.sensitivity || "internal",
    payload: parseJson(row.payload_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at || null,
  };
}

function rowToRun(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    appId: row.app_id,
    trigger: row.trigger || "manual",
    title: row.title,
    status: row.status as WorkspaceRunStatus,
    inputArtifactIds: parseJson<string[]>(row.input_artifact_ids_json, []),
    outputArtifactIds: parseJson<string[]>(row.output_artifact_ids_json, []),
    logs: parseJson<unknown[]>(row.logs_json, []),
    metrics: parseJson<Record<string, unknown>>(row.metrics_json, {}),
    cancellationRequested: Boolean(row.cancellation_requested),
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToDocument(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    kind: row.kind,
    body: row.body || "",
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    version: row.version,
    sourceArtifactId: row.source_artifact_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToMemory(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    text: row.text,
    category: row.category || "general",
    sourceArtifactId: row.source_artifact_id || null,
    confidence: row.confidence,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToSkill(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description || "",
    body: row.body || "",
    tags: parseJson<string[]>(row.tags_json, []),
    status: row.status || "draft",
    auditScore: row.audit_score,
    lastAuditAt: row.last_audit_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTask(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    notes: row.notes || "",
    status: row.status || "open",
    priority: row.priority || "normal",
    dueAt: row.due_at || null,
    recurrence: parseJson<Record<string, unknown> | null>(row.recurrence_json, null),
    sourceArtifactId: row.source_artifact_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToToken(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    prefix: row.prefix,
    scopes: parseJson<string[]>(row.scopes_json, []),
    revokedAt: row.revoked_at || null,
    lastUsedAt: row.last_used_at || null,
    createdAt: row.created_at,
  };
}

function rowToWebhook(row: any) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    url: row.url,
    method: row.method || "POST",
    headers: parseJson<Record<string, string>>(row.headers_json, {}),
    scopes: parseJson<string[]>(row.scopes_json, []),
    active: Boolean(row.active),
    lastStatus: row.last_status || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToVaultSecret(row: any) {
  return {
    id: row.id,
    key: row.secret_key,
    label: row.label || row.secret_key,
    group: row.secret_group || "general",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function initializeSchema(database: WorkspaceDb) {
  database.pragma("journal_mode = WAL");
  // The desktop app copies the log into the store in a worker (startupCheckpoint.ts, walCheckpointLane.ts). SQLite's own
  // checkpoint is off from the first statement: otherwise the first commit of a start pays for it on this thread (53 s on
  // a cloned 9 GB store, 1 Dec 2026, a new column in a migration).
  if (process.env.GODS_EYE_DESKTOP_TOKEN) database.pragma("wal_autocheckpoint = 0");
  // A log that has started over gives its extra length back.
  database.pragma("journal_size_limit = 67108864");
  // Undo copies of nested steps, and small sorts, stay in memory: each article left a temporary file of 1 MB.
  database.pragma("temp_store = MEMORY");
  database.pragma("busy_timeout = 5000");
  database.pragma("foreign_keys = ON");
  // Index pages of a multi-gigabyte store: 16 MB (the default) was re-read from disk within one article's admission.
  // 64 MB until 22 Dec 2026: with 32 MB, 500 new articles took the same processor time and the same 70 MB from the disk.
  database.pragma("cache_size = -32768");
  database.exec(`
    CREATE TABLE IF NOT EXISTS workspace_artifacts (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      app_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      source_refs_json TEXT NOT NULL DEFAULT '[]',
      sensitivity TEXT NOT NULL DEFAULT 'internal',
      payload_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_artifacts_app ON workspace_artifacts(app_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_workspace_artifacts_kind ON workspace_artifacts(kind, updated_at DESC);

    CREATE TABLE IF NOT EXISTS workspace_runs (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      app_id TEXT NOT NULL,
      trigger TEXT NOT NULL DEFAULT 'manual',
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      input_artifact_ids_json TEXT NOT NULL DEFAULT '[]',
      output_artifact_ids_json TEXT NOT NULL DEFAULT '[]',
      logs_json TEXT NOT NULL DEFAULT '[]',
      metrics_json TEXT NOT NULL DEFAULT '{}',
      cancellation_requested INTEGER NOT NULL DEFAULT 0,
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_runs_app ON workspace_runs(app_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_workspace_runs_status ON workspace_runs(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS workspace_documents (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'markdown',
      body TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      source_artifact_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_memories (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      text TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      source_artifact_id TEXT,
      confidence REAL NOT NULL DEFAULT 0.7,
      pinned INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_skills (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      name TEXT NOT NULL,
      description TEXT,
      body TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'draft',
      audit_score REAL NOT NULL DEFAULT 0,
      last_audit_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_tasks (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      title TEXT NOT NULL,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'normal',
      due_at TEXT,
      recurrence_json TEXT,
      source_artifact_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_api_tokens (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      name TEXT NOT NULL,
      prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      scopes_json TEXT NOT NULL DEFAULT '[]',
      revoked_at TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_webhooks (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'POST',
      headers_json TEXT NOT NULL DEFAULT '{}',
      scopes_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      secret_hash TEXT,
      last_status TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_vault_secrets (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      secret_key TEXT NOT NULL UNIQUE,
      label TEXT,
      secret_group TEXT NOT NULL DEFAULT 'general',
      ciphertext TEXT NOT NULL,
      iv TEXT NOT NULL,
      tag TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_audit_events (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      actor TEXT NOT NULL DEFAULT 'local-user',
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_auth_sessions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL DEFAULT '${OWNER}',
      user_id TEXT NOT NULL DEFAULT '${OWNER}',
      created_at TEXT NOT NULL,
      expires_at TEXT,
      revoked_at TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
}

export function getWorkspaceDb() {
  if (!db?.open) {
    ensureDataDir();
    db = takeWriteLockFirst(new Database(DB_PATH));
    initializeSchema(db);
  }
  return db;
}

function audit(action: string, resourceType: string, resourceId?: string, metadata?: unknown) {
  getWorkspaceDb().prepare(`
    INSERT INTO workspace_audit_events (id, owner_id, actor, action, resource_type, resource_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id("audit"), OWNER, "local-user", action, resourceType, resourceId || null, json(metadata || {}), nowIso());
}

/** A protected locator must not create a replacement key if a vault was lost. */
export function hasLocalVaultKey(){
  return !!process.env.GODS_EYE_VAULT_KEY?.trim()||fs.existsSync(path.join(DATA_DIR,'workspace-vault.key'));
}

function vaultKeyMaterial() {
  const configured = process.env.GODS_EYE_VAULT_KEY?.trim();
  if (configured) return configured;
  ensureDataDir();
  const keyPath = path.join(DATA_DIR, "workspace-vault.key");
  if (!fs.existsSync(keyPath)) {
    fs.writeFileSync(keyPath, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  }
  return fs.readFileSync(keyPath, "utf8").trim();
}

/** Internal recovery context; never expose this key through a JSON route. */
export function workspaceRecoveryContext(){return {databasePath:DB_PATH,keyMaterial:vaultKeyMaterial()};}

export class LocalVaultUnavailable extends Error {
  constructor(){super('Local protected storage is unavailable.');}
}
function vaultKey(access?:'existing-only') {
  let material:string;
  if(access==='existing-only'){
    // Read the actual key in this operation. Never call the initialization
    // owner in response to a missing or empty file, including after a wait.
    try{
      material=process.env.GODS_EYE_VAULT_KEY?.trim()||
        fs.readFileSync(path.join(DATA_DIR,'workspace-vault.key'),'utf8').trim();
    }catch{throw new LocalVaultUnavailable();}
    if(!material)throw new LocalVaultUnavailable();
  }else material=vaultKeyMaterial();
  return crypto.createHash("sha256").update(material).digest();
}

export function encryptLocalSecret(value: string, associatedData?: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", vaultKey(), iv);
  if (associatedData) cipher.setAAD(Buffer.from(associatedData, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptLocalSecret(row: { ciphertext: string; iv: string; tag: string }, associatedData?: string) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", vaultKey(), Buffer.from(row.iv, "base64"));
  if (associatedData) decipher.setAAD(Buffer.from(associatedData, "utf8"));
  decipher.setAuthTag(Buffer.from(row.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(row.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

// Original bytes need no text/base64 round trip. Keep the same local vault and
// authenticated identity binding; only this binary storage encoding is new.
export function encryptLocalBytes(value: Buffer, associatedData: string, access?:'existing-only') {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', vaultKey(access), iv);
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  return { ciphertext: Buffer.concat([cipher.update(value), cipher.final()]), iv, tag: cipher.getAuthTag() };
}
export function decryptLocalBytes(row: {ciphertext:Buffer;iv:Buffer;tag:Buffer}, associatedData:string, access?:'existing-only') {
  const decipher = crypto.createDecipheriv('aes-256-gcm', vaultKey(access), row.iv);
  decipher.setAAD(Buffer.from(associatedData, 'utf8'));decipher.setAuthTag(row.tag);
  return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]);
}

export const workspaceStore = {
  path: DB_PATH,
  backupTables: [
    "workspace_artifacts",
    "workspace_runs",
    "workspace_documents",
    "workspace_memories",
    "workspace_skills",
    "workspace_tasks",
    "workspace_api_tokens",
    "workspace_webhooks",
    "workspace_vault_secrets",
    "workspace_audit_events",
    "workspace_auth_sessions",
  ],

  createArtifact(input: WorkspaceArtifactInput) {
    const database = getWorkspaceDb();
    const recordId = input.id || id("artifact");
    const at = nowIso();
    database.prepare(`
      INSERT OR REPLACE INTO workspace_artifacts
      (id, owner_id, app_id, kind, title, summary, tags_json, source_refs_json, sensitivity, payload_json, created_at, updated_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM workspace_artifacts WHERE id = ?), ?), ?, ?)
    `).run(
      recordId,
      input.ownerId || OWNER,
      input.appId,
      input.kind,
      input.title,
      input.summary || "",
      json(input.tags || []),
      json(input.sourceRefs || []),
      input.sensitivity || "internal",
      json(input.payload ?? null),
      recordId,
      at,
      at,
      input.expiresAt || null,
    );
    audit("upsert", "artifact", recordId, { appId: input.appId, kind: input.kind });
    return this.getArtifact(recordId);
  },

  getArtifact(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_artifacts WHERE id = ?").get(recordId);
    return row ? rowToArtifact(row) : null;
  },

  deleteArtifact(recordId: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_artifacts WHERE id = ?").run(recordId);
    if (info.changes) audit("delete", "artifact", recordId);
    return info.changes > 0;
  },

  createRun(input: WorkspaceRunInput) {
    const database = getWorkspaceDb();
    const recordId = input.id || id("run");
    const at = nowIso();
    const status = input.status || "queued";
    database.prepare(`
      INSERT OR REPLACE INTO workspace_runs
      (id, owner_id, app_id, trigger, title, status, input_artifact_ids_json, output_artifact_ids_json, logs_json, metrics_json, cancellation_requested, started_at, finished_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT cancellation_requested FROM workspace_runs WHERE id = ?), 0), ?, ?, COALESCE((SELECT created_at FROM workspace_runs WHERE id = ?), ?), ?)
    `).run(
      recordId,
      input.ownerId || OWNER,
      input.appId,
      input.trigger || "manual",
      input.title,
      status,
      json(input.inputArtifactIds || []),
      json(input.outputArtifactIds || []),
      json(input.logs || []),
      json(input.metrics || {}),
      recordId,
      input.startedAt || (status === "running" ? at : null),
      input.finishedAt || null,
      recordId,
      at,
      at,
    );
    audit("upsert", "run", recordId, { appId: input.appId, status });
    return this.getRun(recordId);
  },

  updateRun(recordId: string, updates: Partial<WorkspaceRunInput> & { cancellationRequested?: boolean }) {
    const current = this.getRun(recordId);
    if (!current) return null;
    const next = {
      ...current,
      appId: updates.appId ?? current.appId,
      trigger: updates.trigger ?? current.trigger,
      title: updates.title ?? current.title,
      status: updates.status ?? current.status,
      inputArtifactIds: updates.inputArtifactIds ?? current.inputArtifactIds,
      outputArtifactIds: updates.outputArtifactIds ?? current.outputArtifactIds,
      logs: updates.logs ?? current.logs,
      metrics: updates.metrics ?? current.metrics,
      cancellationRequested: typeof updates.cancellationRequested === "boolean" ? updates.cancellationRequested : current.cancellationRequested,
    };
    const finishedAt = updates.finishedAt ?? (
      ["succeeded", "failed", "cancelled"].includes(String(updates.status || "")) ? nowIso() : current.finishedAt
    );
    getWorkspaceDb().prepare(`
      UPDATE workspace_runs
      SET app_id = ?, trigger = ?, title = ?, status = ?, input_artifact_ids_json = ?, output_artifact_ids_json = ?,
          logs_json = ?, metrics_json = ?, cancellation_requested = ?, started_at = ?, finished_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.appId,
      next.trigger,
      next.title,
      next.status,
      json(next.inputArtifactIds),
      json(next.outputArtifactIds),
      json(next.logs),
      json(next.metrics),
      next.cancellationRequested ? 1 : 0,
      updates.startedAt ?? current.startedAt,
      finishedAt,
      nowIso(),
      recordId,
    );
    audit("update", "run", recordId, { status: next.status, cancellationRequested: next.cancellationRequested });
    return this.getRun(recordId);
  },

  listRuns(filters: { appId?: string; status?: string; limit?: number }) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.appId) {
      clauses.push("app_id = ?");
      params.push(filters.appId);
    }
    if (filters.status) {
      clauses.push("status = ?");
      params.push(filters.status);
    }
    const limit = Math.max(1, Math.min(Number(filters.limit || 100), 500));
    return getWorkspaceDb().prepare(`
      SELECT * FROM workspace_runs
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(...params, limit).map(rowToRun);
  },

  getRun(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_runs WHERE id = ?").get(recordId);
    return row ? rowToRun(row) : null;
  },

  upsertDocument(input: any) {
    const recordId = input.id || id("doc");
    const at = nowIso();
    getWorkspaceDb().prepare(`
      INSERT OR REPLACE INTO workspace_documents
      (id, owner_id, title, kind, body, metadata_json, version, source_artifact_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, COALESCE((SELECT version + 1 FROM workspace_documents WHERE id = ?), 1), ?, COALESCE((SELECT created_at FROM workspace_documents WHERE id = ?), ?), ?)
    `).run(recordId, OWNER, input.title, input.kind || "markdown", input.body || "", json(input.metadata || {}), recordId, input.sourceArtifactId || null, recordId, at, at);
    audit("upsert", "document", recordId);
    return this.getDocument(recordId);
  },

  listDocuments(limit = 100) {
    return getWorkspaceDb().prepare("SELECT * FROM workspace_documents ORDER BY updated_at DESC LIMIT ?").all(Math.max(1, Math.min(Number(limit), 500))).map(rowToDocument);
  },

  getDocument(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_documents WHERE id = ?").get(recordId);
    return row ? rowToDocument(row) : null;
  },

  deleteDocument(recordId: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_documents WHERE id = ?").run(recordId);
    if (info.changes) audit("delete", "document", recordId);
    return info.changes > 0;
  },

  createMemory(input: any) {
    const recordId = input.id || id("mem");
    const at = nowIso();
    getWorkspaceDb().prepare(`
      INSERT OR REPLACE INTO workspace_memories
      (id, owner_id, text, category, source_artifact_id, confidence, pinned, archived, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM workspace_memories WHERE id = ?), ?), ?)
    `).run(recordId, OWNER, input.text, input.category || "general", input.sourceArtifactId || null, Number(input.confidence ?? 0.7), input.pinned ? 1 : 0, input.archived ? 1 : 0, recordId, at, at);
    audit("upsert", "memory", recordId, { category: input.category || "general" });
    return this.getMemory(recordId);
  },

  listMemories(filters: { category?: string; includeArchived?: boolean; limit?: number }) {
    const clauses = filters.includeArchived ? [] : ["archived = 0"];
    const params: unknown[] = [];
    if (filters.category) {
      clauses.push("category = ?");
      params.push(filters.category);
    }
    const limit = Math.max(1, Math.min(Number(filters.limit || 100), 500));
    return getWorkspaceDb().prepare(`
      SELECT * FROM workspace_memories
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY pinned DESC, updated_at DESC
      LIMIT ?
    `).all(...params, limit).map(rowToMemory);
  },

  getMemory(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_memories WHERE id = ?").get(recordId);
    return row ? rowToMemory(row) : null;
  },

  deleteMemory(recordId: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_memories WHERE id = ?").run(recordId);
    if (info.changes) audit("delete", "memory", recordId);
    return info.changes > 0;
  },

  upsertSkill(input: any) {
    const recordId = input.id || id("skill");
    const at = nowIso();
    getWorkspaceDb().prepare(`
      INSERT OR REPLACE INTO workspace_skills
      (id, owner_id, name, description, body, tags_json, status, audit_score, last_audit_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM workspace_skills WHERE id = ?), ?), ?)
    `).run(recordId, OWNER, input.name, input.description || "", input.body || "", json(input.tags || []), input.status || "draft", Number(input.auditScore || 0), input.lastAuditAt || null, recordId, at, at);
    audit("upsert", "skill", recordId, { status: input.status || "draft" });
    return this.getSkill(recordId);
  },

  listSkills(filters: { status?: string; limit?: number }) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.status) {
      clauses.push("status = ?");
      params.push(filters.status);
    }
    const limit = Math.max(1, Math.min(Number(filters.limit || 100), 500));
    return getWorkspaceDb().prepare(`
      SELECT * FROM workspace_skills
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(...params, limit).map(rowToSkill);
  },

  getSkill(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_skills WHERE id = ?").get(recordId);
    return row ? rowToSkill(row) : null;
  },

  deleteSkill(recordId: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_skills WHERE id = ?").run(recordId);
    if (info.changes) audit("delete", "skill", recordId);
    return info.changes > 0;
  },

  upsertTask(input: any) {
    const recordId = input.id || id("task");
    const at = nowIso();
    getWorkspaceDb().prepare(`
      INSERT OR REPLACE INTO workspace_tasks
      (id, owner_id, title, notes, status, priority, due_at, recurrence_json, source_artifact_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM workspace_tasks WHERE id = ?), ?), ?)
    `).run(recordId, OWNER, input.title, input.notes || "", input.status || "open", input.priority || "normal", input.dueAt || null, json(input.recurrence || null), input.sourceArtifactId || null, recordId, at, at);
    audit("upsert", "task", recordId, { status: input.status || "open" });
    return this.getTask(recordId);
  },

  listTasks(filters: { status?: string; limit?: number }) {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filters.status) {
      clauses.push("status = ?");
      params.push(filters.status);
    }
    const limit = Math.max(1, Math.min(Number(filters.limit || 100), 500));
    return getWorkspaceDb().prepare(`
      SELECT * FROM workspace_tasks
      ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
      ORDER BY COALESCE(due_at, updated_at) ASC
      LIMIT ?
    `).all(...params, limit).map(rowToTask);
  },

  getTask(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_tasks WHERE id = ?").get(recordId);
    return row ? rowToTask(row) : null;
  },

  deleteTask(recordId: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_tasks WHERE id = ?").run(recordId);
    if (info.changes) audit("delete", "task", recordId);
    return info.changes > 0;
  },

  createApiToken(input: { name: string; scopes?: string[] }) {
    const raw = `ge_${crypto.randomBytes(32).toString("base64url")}`;
    const prefix = raw.slice(0, 10);
    const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
    const recordId = id("token");
    getWorkspaceDb().prepare(`
      INSERT INTO workspace_api_tokens (id, owner_id, name, prefix, token_hash, scopes_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(recordId, OWNER, input.name, prefix, tokenHash, json(input.scopes || ["workspace:read"]), nowIso());
    audit("create", "api_token", recordId, { scopes: input.scopes || ["workspace:read"] });
    return { token: raw, record: this.getApiToken(recordId) };
  },

  listApiTokens() {
    return getWorkspaceDb().prepare("SELECT * FROM workspace_api_tokens ORDER BY created_at DESC").all().map(rowToToken);
  },

  getApiToken(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_api_tokens WHERE id = ?").get(recordId);
    return row ? rowToToken(row) : null;
  },

  revokeApiToken(recordId: string) {
    const at = nowIso();
    const info = getWorkspaceDb().prepare("UPDATE workspace_api_tokens SET revoked_at = ? WHERE id = ?").run(at, recordId);
    if (info.changes) audit("revoke", "api_token", recordId);
    return info.changes > 0;
  },

  upsertWebhook(input: any) {
    const recordId = input.id || id("webhook");
    const at = nowIso();
    const secretHash = input.secret ? crypto.createHash("sha256").update(String(input.secret)).digest("hex") : null;
    getWorkspaceDb().prepare(`
      INSERT OR REPLACE INTO workspace_webhooks
      (id, owner_id, name, url, method, headers_json, scopes_json, active, secret_hash, last_status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT secret_hash FROM workspace_webhooks WHERE id = ?)), COALESCE((SELECT last_status FROM workspace_webhooks WHERE id = ?), NULL), COALESCE((SELECT created_at FROM workspace_webhooks WHERE id = ?), ?), ?)
    `).run(recordId, OWNER, input.name, input.url, input.method || "POST", json(input.headers || {}), json(input.scopes || []), input.active === false ? 0 : 1, secretHash, recordId, recordId, recordId, at, at);
    audit("upsert", "webhook", recordId, { active: input.active !== false });
    return this.getWebhook(recordId);
  },

  listWebhooks() {
    return getWorkspaceDb().prepare("SELECT * FROM workspace_webhooks ORDER BY updated_at DESC").all().map(rowToWebhook);
  },

  getWebhook(recordId: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_webhooks WHERE id = ?").get(recordId);
    return row ? rowToWebhook(row) : null;
  },

  deleteWebhook(recordId: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_webhooks WHERE id = ?").run(recordId);
    if (info.changes) audit("delete", "webhook", recordId);
    return info.changes > 0;
  },

  setVaultSecret(input: { key: string; value: string; label?: string; group?: string }) {
    const recordId = id("secret");
    const at = nowIso();
    const encrypted = encryptLocalSecret(input.value);
    getWorkspaceDb().prepare(`
      INSERT INTO workspace_vault_secrets
      (id, owner_id, secret_key, label, secret_group, ciphertext, iv, tag, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(secret_key) DO UPDATE SET
        label = excluded.label,
        secret_group = excluded.secret_group,
        ciphertext = excluded.ciphertext,
        iv = excluded.iv,
        tag = excluded.tag,
        updated_at = excluded.updated_at
    `).run(recordId, OWNER, input.key, input.label || input.key, input.group || "general", encrypted.ciphertext, encrypted.iv, encrypted.tag, at, at);
    audit("upsert", "vault_secret", input.key, { group: input.group || "general" });
    return this.listVaultSecrets().find((secret) => secret.key === input.key) || null;
  },

  listVaultSecrets() {
    return getWorkspaceDb().prepare("SELECT * FROM workspace_vault_secrets ORDER BY secret_group ASC, secret_key ASC").all().map(rowToVaultSecret);
  },

  revealVaultSecret(secretKey: string) {
    const row = getWorkspaceDb().prepare("SELECT * FROM workspace_vault_secrets WHERE secret_key = ?").get(secretKey);
    if (!row) return null;
    audit("reveal", "vault_secret", secretKey);
    return { ...rowToVaultSecret(row), value: decryptLocalSecret(row) };
  },

  deleteVaultSecret(secretKey: string) {
    const info = getWorkspaceDb().prepare("DELETE FROM workspace_vault_secrets WHERE secret_key = ?").run(secretKey);
    if (info.changes) audit("delete", "vault_secret", secretKey);
    return info.changes > 0;
  },

  listAuditEvents(limit = 200) {
    return getWorkspaceDb().prepare("SELECT * FROM workspace_audit_events ORDER BY created_at DESC LIMIT ?").all(Math.max(1, Math.min(Number(limit), 1000))).map((row: any) => ({
      id: row.id,
      ownerId: row.owner_id,
      actor: row.actor,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
      createdAt: row.created_at,
    }));
  },

  createAuthSession(metadata: unknown = {}) {
    const recordId = id("session");
    const at = nowIso();
    getWorkspaceDb().prepare(`
      INSERT INTO workspace_auth_sessions (id, owner_id, user_id, created_at, expires_at, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(recordId, OWNER, OWNER, at, null, json(metadata));
    audit("create", "auth_session", recordId);
    return { id: recordId, ownerId: OWNER, userId: OWNER, createdAt: at, expiresAt: null, revokedAt: null, metadata };
  },

  listAuthSessions() {
    return getWorkspaceDb().prepare("SELECT * FROM workspace_auth_sessions ORDER BY created_at DESC LIMIT 100").all().map((row: any) => ({
      id: row.id,
      ownerId: row.owner_id,
      userId: row.user_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    }));
  },

  revokeAuthSession(recordId: string) {
    const info = getWorkspaceDb().prepare("UPDATE workspace_auth_sessions SET revoked_at = ? WHERE id = ?").run(nowIso(), recordId);
    if (info.changes) audit("revoke", "auth_session", recordId);
    return info.changes > 0;
  },

  exportBackup() {
    const database = getWorkspaceDb();
    const restorableTables = this.backupTables.filter((table) => !NON_RESTORABLE_BACKUP_TABLES.has(table));
    const redactValue = (key: string, value: unknown): unknown => {
      if (/api[_-]?key|secret|token|password|credential|authorization|cookie|refresh_token|private_key/i.test(key)) {
        return '[redacted]';
      }
      if (typeof value === 'string' && /_json$/i.test(key)) {
        try {
          const parsed = JSON.parse(value);
          const redacted = redactValue('', parsed);
          return JSON.stringify(redacted);
        } catch {
          return value;
        }
      }
      if (Array.isArray(value)) return value.map((item) => redactValue('', item));
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([nestedKey, nestedValue]) => [nestedKey, redactValue(nestedKey, nestedValue)]));
      }
      return value;
    };
    return {
      exportedAt: nowIso(),
      version: 1,
      redactionNotice: 'Sensitive key fields were redacted. API-token, vault-secret, and webhook endpoint tables are intentionally omitted because a redacted export cannot restore them safely.',
      omittedTables: [...NON_RESTORABLE_BACKUP_TABLES],
      tables: Object.fromEntries(restorableTables.map((table) => [
        table,
        database.prepare(`SELECT * FROM ${table}`).all().map((row) => (
          row && typeof row === 'object'
            ? Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([key, value]) => [key, redactValue(key, value)]))
            : row
        )),
      ])),
    };
  },

  importBackup(input: any, options: { replace?: boolean } = {}) {
    if (!input || typeof input !== "object" || !input.tables || typeof input.tables !== "object") {
      throw Object.assign(new Error("Invalid workspace backup payload"), { statusCode: 400 });
    }

    const database = getWorkspaceDb();
    const imported: Record<string, number> = {};
    const restorableTables = this.backupTables.filter((table) => !NON_RESTORABLE_BACKUP_TABLES.has(table));
    const transaction = database.transaction(() => {
      for (const table of restorableTables) {
        const rows = Array.isArray(input.tables[table]) ? input.tables[table] : [];
        imported[table] = 0;
        if (options.replace && Object.prototype.hasOwnProperty.call(input.tables, table)) {
          database.prepare(`DELETE FROM ${table}`).run();
        }
        if (rows.length === 0) continue;

        const columns = database.prepare(`PRAGMA table_info(${table})`).all().map((column: any) => String(column.name));
        const columnSet = new Set(columns);
        for (const row of rows) {
          if (!row || typeof row !== "object" || Array.isArray(row)) continue;
          const safeColumns = Object.keys(row).filter((column) => columnSet.has(column) && row[column] !== '[redacted]');
          if (safeColumns.length === 0) continue;
          const placeholders = safeColumns.map(() => "?").join(", ");
          const values = safeColumns.map((column) => row[column]);
          database.prepare(`
            INSERT OR REPLACE INTO ${table} (${safeColumns.join(", ")})
            VALUES (${placeholders})
          `).run(...values);
          imported[table] += 1;
        }
      }
    });
    transaction();
    audit("import", "backup", undefined, { imported, replace: Boolean(options.replace) });
    return { imported, replace: Boolean(options.replace) };
  },
};
