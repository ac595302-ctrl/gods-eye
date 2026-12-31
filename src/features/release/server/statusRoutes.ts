import type { Express, Request } from 'express';

interface StatusDependencies {
  version: string;
  isDevelopment: boolean;
  configStatus: () => { models: Record<string, boolean> };
  workspaceReady: () => boolean;
  jsonBodyLimitBytes: () => number;
  uptime?: () => number;
}

/** Composition only: authentication, request IDs and error middleware stay in the server. */
export function registerReleaseStatusRoutes(app: Express, dependencies: StatusDependencies) {
  app.get('/api/health', async (req, res) => {
    const [config, sqliteReady] = await Promise.all([
      Promise.resolve().then(dependencies.configStatus),
      Promise.resolve().then(dependencies.workspaceReady),
    ]);
    const checks = [
      { name: 'config', ok: Boolean(config), required: true },
      { name: 'workspace-sqlite', ok: sqliteReady, required: true },
      { name: 'ai', ok: Object.values(config.models).some(Boolean), required: false },
    ];
    res.json({
      status: checks.every(check => !check.required || check.ok) ? 'ok' : 'degraded',
      version: dependencies.version,
      environment: dependencies.isDevelopment ? 'development' : 'production',
      uptimeSeconds: Math.round((dependencies.uptime || process.uptime)()),
      requestId: (req as Request & { requestId?: string }).requestId || null,
      checks,
    });
  });
  app.get('/api/config/status', (_req, res) => res.json(dependencies.configStatus()));
  app.get('/api/config/upload-limits', (_req, res) => res.json({
    jsonBodyLimitBytes: dependencies.jsonBodyLimitBytes(),
    parseDocumentMaxBytes: 8_000_000,
  }));
}
