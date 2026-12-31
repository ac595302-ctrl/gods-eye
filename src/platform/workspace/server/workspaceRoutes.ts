import { registerOriginalRoutes } from "./originalRoutes";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import { workspaceStore } from "./workspaceStore";

type WorkspaceRouteDeps = {
  authorizeMapParent?: import('./originalMapParent').AuthorizeMapParent;
  requireLocalMutation: RequestHandler;
  requireSensitiveRead: RequestHandler;
  safeExternalFetch: (
    url: string,
    init?: RequestInit,
    options?: { timeoutMs?: number; maxRedirects?: number },
  ) => Promise<{ response: { ok: boolean; status: number }; finalUrl: string }>;
};

function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

function idFromReq(req: Request) {
  return String(req.params.id || "").trim();
}

function limitFromReq(req: Request, fallback = 100) {
  return Math.max(1, Math.min(Number(req.query.limit || fallback), 500));
}

function requireString(value: unknown, name: string) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw Object.assign(new Error(`${name} is required`), { statusCode: 400 });
  return text;
}

function routeError(error: unknown, res: Response) {
  const statusCode = Number((error as { statusCode?: number })?.statusCode || 500);
  const message = error instanceof Error ? error.message : "Workspace request failed";
  res.status(statusCode).json({ error: message });
}

export function registerWorkspaceRoutes(app: Express, deps: WorkspaceRouteDeps) {
  const read = deps.requireSensitiveRead;
  const mutate = deps.requireLocalMutation;
  registerOriginalRoutes(app,read,mutate,deps.authorizeMapParent);

  app.get("/api/workspace/status", read, (_req, res) => {
    res.json({
      ok: true,
      mode: "local-first-secure",
      databasePath: workspaceStore.path,
      capabilities: {
        documents: true,
        memories: true,
        skills: true,
        tasks: true,
        apiTokens: true,
        webhooks: true,
        vault: true,
        audit: true,
        backup: true,
      },
    });
  });

  app.get("/api/documents", read, (req, res) => res.json({ documents: workspaceStore.listDocuments(limitFromReq(req)) }));
  app.post("/api/documents", mutate, (req, res) => {
    try {
      res.status(201).json({ document: workspaceStore.upsertDocument({
        id: typeof req.body?.id === "string" ? req.body.id : undefined,
        title: requireString(req.body?.title, "title"),
        kind: typeof req.body?.kind === "string" ? req.body.kind : "markdown",
        body: typeof req.body?.body === "string" ? req.body.body : "",
        metadata: req.body?.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {},
        sourceArtifactId: typeof req.body?.sourceArtifactId === "string" ? req.body.sourceArtifactId : undefined,
      }) });
    } catch (error) {
      routeError(error, res);
    }
  });
  app.get("/api/documents/:id", read, (req, res) => {
    const document = workspaceStore.getDocument(idFromReq(req));
    if (!document) return res.status(404).json({ error: "Document not found" });
    res.json({ document });
  });
  app.delete("/api/documents/:id", mutate, (req, res) => res.json({ ok: workspaceStore.deleteDocument(idFromReq(req)) }));

  app.get("/api/memory", read, (req, res) => res.json({ memories: workspaceStore.listMemories({
    category: typeof req.query.category === "string" ? req.query.category : undefined,
    includeArchived: req.query.includeArchived === "1" || req.query.includeArchived === "true",
    limit: limitFromReq(req),
  }) }));
  app.post("/api/memory", mutate, (req, res) => {
    try {
      res.status(201).json({ memory: workspaceStore.createMemory(req.body || {}) });
    } catch (error) {
      routeError(error, res);
    }
  });
  app.delete("/api/memory/:id", mutate, (req, res) => res.json({ ok: workspaceStore.deleteMemory(idFromReq(req)) }));

  app.get("/api/skills", read, (req, res) => res.json({ skills: workspaceStore.listSkills({
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    limit: limitFromReq(req),
  }) }));
  app.post("/api/skills", mutate, (req, res) => {
    try {
      res.status(201).json({ skill: workspaceStore.upsertSkill({
        ...req.body,
        name: requireString(req.body?.name, "name"),
      }) });
    } catch (error) {
      routeError(error, res);
    }
  });
  app.delete("/api/skills/:id", mutate, (req, res) => res.json({ ok: workspaceStore.deleteSkill(idFromReq(req)) }));

  app.get("/api/tasks", read, (req, res) => res.json({ tasks: workspaceStore.listTasks({
    status: typeof req.query.status === "string" ? req.query.status : undefined,
    limit: limitFromReq(req),
  }) }));
  app.post("/api/tasks", mutate, (req, res) => {
    try {
      res.status(201).json({ task: workspaceStore.upsertTask({
        ...req.body,
        title: requireString(req.body?.title, "title"),
      }) });
    } catch (error) {
      routeError(error, res);
    }
  });
  app.delete("/api/tasks/:id", mutate, (req, res) => res.json({ ok: workspaceStore.deleteTask(idFromReq(req)) }));

  app.get("/api/tokens", read, (_req, res) => res.json({ tokens: workspaceStore.listApiTokens() }));
  app.post("/api/tokens", mutate, (req, res) => {
    try {
      res.status(201).json(workspaceStore.createApiToken({
        name: requireString(req.body?.name, "name"),
        scopes: Array.isArray(req.body?.scopes) ? req.body.scopes.map(String) : ["workspace:read"],
      }));
    } catch (error) {
      routeError(error, res);
    }
  });
  app.delete("/api/tokens/:id", mutate, (req, res) => res.json({ ok: workspaceStore.revokeApiToken(idFromReq(req)) }));

  app.get("/api/webhooks", read, (_req, res) => res.json({ webhooks: workspaceStore.listWebhooks() }));
  app.post("/api/webhooks", mutate, (req, res) => {
    try {
      res.status(201).json({ webhook: workspaceStore.upsertWebhook({
        ...req.body,
        name: requireString(req.body?.name, "name"),
        url: requireString(req.body?.url, "url"),
      }) });
    } catch (error) {
      routeError(error, res);
    }
  });
  app.post("/api/webhooks/:id/test", mutate, asyncRoute(async (req, res) => {
    const webhook = workspaceStore.getWebhook(idFromReq(req));
    if (!webhook) return res.status(404).json({ error: "Webhook not found" });
    const dryRun = req.body?.dryRun !== false;
    if (dryRun) return res.json({ ok: true, dryRun: true, webhook, payload: req.body?.payload || { type: "workspace.test" } });
    const { response } = await deps.safeExternalFetch(webhook.url, {
      method: webhook.method,
      headers: { "Content-Type": "application/json", ...webhook.headers },
      body: JSON.stringify(req.body?.payload || { type: "workspace.test", sentAt: new Date().toISOString() }),
    // Webhook headers can contain credentials. Never forward them across a
    // redirect; callers must configure the final HTTPS endpoint explicitly.
    }, { timeoutMs: 8_000, maxRedirects: 0 });
    res.json({ ok: response.ok, status: response.status });
  }));
  app.delete("/api/webhooks/:id", mutate, (req, res) => res.json({ ok: workspaceStore.deleteWebhook(idFromReq(req)) }));

  app.get("/api/vault", read, (_req, res) => res.json({ secrets: workspaceStore.listVaultSecrets() }));
  app.post("/api/vault", mutate, (req, res) => {
    try {
      res.status(201).json({ secret: workspaceStore.setVaultSecret({
        key: requireString(req.body?.key, "key"),
        value: requireString(req.body?.value, "value"),
        label: typeof req.body?.label === "string" ? req.body.label : undefined,
        group: typeof req.body?.group === "string" ? req.body.group : undefined,
      }) });
    } catch (error) {
      routeError(error, res);
    }
  });
  app.get("/api/vault/:key/reveal", read, (req, res) => {
    const secret = workspaceStore.revealVaultSecret(String(req.params.key || ""));
    if (!secret) return res.status(404).json({ error: "Secret not found" });
    res.json({ secret });
  });
  app.delete("/api/vault/:key", mutate, (req, res) => res.json({ ok: workspaceStore.deleteVaultSecret(String(req.params.key || "")) }));

  app.get("/api/workspace/audit", read, (req, res) => res.json({ events: workspaceStore.listAuditEvents(limitFromReq(req, 200)) }));

  app.get("/api/auth/status", read, (_req, res) => {
    res.json({
      mode: "local-first-secure",
      ownerId: "local-owner",
      authenticated: true,
      twoFactorEnabled: false,
      sessions: workspaceStore.listAuthSessions(),
    });
  });
  app.post("/api/auth/session", mutate, (req, res) => res.status(201).json({ session: workspaceStore.createAuthSession(req.body?.metadata || {}) }));
  app.post("/api/auth/sessions/:id/revoke", mutate, (req, res) => res.json({ ok: workspaceStore.revokeAuthSession(idFromReq(req)) }));

  app.get("/api/backup/export", read, (_req, res) => {
    const backup = workspaceStore.exportBackup();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="gods-eye-workspace-backup-${Date.now()}.json"`);
    res.send(JSON.stringify(backup, null, 2));
  });

  app.post("/api/backup/import", mutate, (req, res) => {
    try {
      res.json({
        ok: true,
        ...workspaceStore.importBackup(req.body?.backup || req.body, {
          replace: req.body?.replace === true,
        }),
      });
    } catch (error) {
      routeError(error, res);
    }
  });
}
