import type { Express, RequestHandler } from 'express';
import type { ServerAIProvider, createProviderStateRuntime } from './providerStateRuntime';
import type { createSettingsStatusRuntime } from '../../settings/server/statusRuntime';

type ProviderState = ReturnType<typeof createProviderStateRuntime>;
export function registerProviderStatusRoutes(app: Express, { getConfigStatus, activeAIProviderCooldown, aiProviderCooldowns, persistAIProviderCooldowns, requireLocalMutation }: Pick<ProviderState, 'activeAIProviderCooldown' | 'aiProviderCooldowns' | 'persistAIProviderCooldowns'> & { getConfigStatus: ReturnType<typeof createSettingsStatusRuntime>['getConfigStatus']; requireLocalMutation: RequestHandler }) {
  // BEGIN PRESERVED PROVIDER STATUS ROUTES
  app.get("/api/ai/status", (_req, res) => {
    const configured = getConfigStatus().models;
    const providers = (Object.keys(configured) as ServerAIProvider[]).map((provider) => {
      const cooldown = activeAIProviderCooldown(provider);
      return {
        provider,
        configured: Boolean(configured[provider as keyof typeof configured]),
        available: Boolean(configured[provider as keyof typeof configured]) && !cooldown,
        cooldownUntil: cooldown ? new Date(cooldown.until).toISOString() : null,
        providerStatus: cooldown?.status || null,
      };
    });
    res.json({ providers });
  });

  app.post("/api/ai/cooldown/reset", requireLocalMutation, (req, res) => {
    const provider = String(req.body?.provider || "").toLowerCase().trim() as ServerAIProvider;
    if (provider) {
      aiProviderCooldowns.delete(provider);
    } else {
      aiProviderCooldowns.clear();
    }
    persistAIProviderCooldowns();
    res.json({ ok: true, cleared: provider || "all" });
  });
  // END PRESERVED PROVIDER STATUS ROUTES

}
