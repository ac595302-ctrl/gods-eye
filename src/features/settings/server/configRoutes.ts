import type { Express, RequestHandler } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { LocalVaultPromotionError, readExistingLocalVaultKey, readExistingLocalWorldMemoryKey } from '../../../platform/memory/server/localVaultPromotion';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { runtimeResourceDirectory } from '../../../server/runtimePaths';
import type { DeploymentAuthPolicy } from '../../../server/deploymentAuth';
import { notifyCredentialChanges } from '../../../platform/connectorChanges';
import type { ServerAIProvider } from '../../ask-ai/server/providerRoutes';

export interface ConfigRouteDependencies {
  requireSensitiveRead: RequestHandler; requireLocalMutation: RequestHandler;
  deploymentAuthPolicy: DeploymentAuthPolicy; logoOverrides?: string;
  CONFIG_KEYS: ReadonlyArray<{key:string;aliases:readonly string[];group:string;label:string}>;
  getEnv(...names:string[]): string; getConfigStatus(): unknown; runtimeEnvPayload(): unknown;
  writeLocalEnvValues(updates: Record<string,string>, extraAllowedKeys?: readonly string[]): void;
  clearAIProviderCooldown(provider: ServerAIProvider): void;
}
/** Mutation authority and environment persistence are injected, never bypassed. */
export function registerConfigRoutes(app: Express, deps: ConfigRouteDependencies) {
  const { requireSensitiveRead, requireLocalMutation, deploymentAuthPolicy, logoOverrides, CONFIG_KEYS,
    getEnv, getConfigStatus, runtimeEnvPayload, writeLocalEnvValues, clearAIProviderCooldown } = deps;
  // BEGIN PRESERVED CONFIG ROUTES
  app.get("/api/config/keys", requireSensitiveRead, (_req, res) => {
    res.json({
      keys: CONFIG_KEYS.map(({ key, aliases, group, label }) => ({
        key,
        aliases,
        group,
        label,
        configured: Boolean(getEnv(key, ...aliases)),
      })),
      status: getConfigStatus(),
    });
  });

  app.post("/api/config/evidence-vault/prepare", requireLocalMutation, (_req, res) => {
    if (deploymentAuthPolicy.mode !== "local") return res.status(403).json({ error: "Local vault preparation is unavailable in remote deployments." });
    if (getEnv("GODS_EYE_VAULT_KEY") && getEnv("GODS_EYE_WORLD_MEMORY_KEY", "GODS_EYE_MEMORY_KEY")) return res.status(409).json({ error: "Both evidence keys are already configured. Restart the server; neither key was replaced." });
    try {
      const updates: Record<string, string> = {};
      if (!getEnv("GODS_EYE_VAULT_KEY")) updates.GODS_EYE_VAULT_KEY = readExistingLocalVaultKey(godsEyeDataPath("workspace-vault.key"));
      if (!getEnv("GODS_EYE_WORLD_MEMORY_KEY", "GODS_EYE_MEMORY_KEY")) updates.GODS_EYE_WORLD_MEMORY_KEY = readExistingLocalWorldMemoryKey(godsEyeDataPath("world-memory/.world-memory-key"));
      writeLocalEnvValues(updates, ["GODS_EYE_VAULT_KEY", "GODS_EYE_WORLD_MEMORY_KEY"]);
      return res.json({ prepared: true, restartRequired: true });
    } catch (error) {
      if (error instanceof LocalVaultPromotionError) return res.status(409).json({ error: error.message });
      return res.status(500).json({ error: "Could not prepare the existing local vault key. Nothing was confirmed." });
    }
  });

  app.get("/api/config/client-env.js", (_req, res) => {
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(`
      window.__GODS_EYE_RUNTIME_ENV__ = window.__GODS_EYE_RUNTIME_ENV__ || {};
      console.warn("God's Eye runtime config now loads through /api/config/client-env.json.");
    `);
  });

  app.get("/api/config/client-env.json", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(runtimeEnvPayload());
  });

  app.post("/api/config/keys", requireLocalMutation, (req, res) => {
    try {
      if (deploymentAuthPolicy.mode !== "local") {
        return res.status(403).json({
          error: "Remote deployments must supply provider credentials through the deployment secret environment.",
          code: "REMOTE_SECRET_PERSISTENCE_DISABLED",
        });
      }
      const rawUpdates = req.body?.updates ?? (Array.isArray(req.body?.removals) ? {} : undefined);
      if (!rawUpdates || typeof rawUpdates !== "object") {
        return res.status(400).json({ error: "Expected updates object" });
      }

      const updates: Record<string, string> = {};
      for (const item of CONFIG_KEYS) {
        const rawValue = rawUpdates[item.key];
        if (typeof rawValue !== "string" || rawValue.trim() === "") continue;

        const value = rawValue.trim();
        updates[item.key] = value;
        for (const alias of item.aliases) updates[alias] = value;
      }
      // A key taken off the Setup checklist: its own name and every alias are emptied, so nothing still reads it.
      const removals = Array.isArray(req.body?.removals) ? req.body.removals : [];
      for (const item of CONFIG_KEYS) if (removals.includes(item.key) && !(item.key in updates)) for (const name of [item.key, ...item.aliases]) updates[name] = "";

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: "No non-empty key values were provided" });
      }

      writeLocalEnvValues(updates);
      notifyCredentialChanges(Object.keys(updates));
      const updatedModelProviders: Partial<Record<string, ServerAIProvider>> = {
        GEMINI_API_KEY: "gemini",
        OPENAI_API_KEY: "openai",
        ANTHROPIC_API_KEY: "anthropic",
        GROQ_API_KEY: "groq",
        OPENROUTER_API_KEY: "openrouter",
        CEREBRAS_API_KEY: "cerebras",
      };
      Object.keys(updates).forEach((key) => {
        const provider = updatedModelProviders[key];
        if (provider) {
          clearAIProviderCooldown(provider);
        }
      });
      res.json({ ok: true, status: getConfigStatus(), updated: Object.keys(updates).filter((key) => !key.startsWith("VITE_")) });
    } catch (error) {
      console.error("Config key update failed:", error);
      res.status(500).json({ error: "Failed to update local keys" });
    }
  });

  app.post("/api/upload-logo", requireLocalMutation, (req, res) => {
    try {
      const { imageBase64 } = req.body;
      if (!imageBase64) return res.status(400).json({ error: "No image provided" });

      const matches = imageBase64.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (!matches || matches.length !== 3) {
        return res.status(400).json({ error: "Invalid base64 string" });
      }
      if (!["image/png", "image/jpeg", "image/webp"].includes(matches[1])) {
        return res.status(400).json({ error: "Logo must be PNG, JPEG, or WEBP" });
      }

      const buffer = Buffer.from(matches[2], 'base64');
      if (buffer.length > 2_000_000) {
        return res.status(413).json({ error: "Logo image is too large" });
      }
      const publicDir = logoOverrides || path.join(runtimeResourceDirectory(), 'public');
      if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
      }

      const logoPath = path.resolve(publicDir, 'logo.png');
      if (!logoPath.startsWith(path.resolve(publicDir))) {
        return res.status(400).json({ error: "Invalid logo path" });
      }
      fs.writeFileSync(logoPath, buffer);
      console.log('Successfully saved logo.png to public directory');
      res.json({ success: true });
    } catch (error) {
      console.error('Error saving logo:', error);
      res.status(500).json({ error: "Failed to save logo" });
    }
  });

  // END PRESERVED CONFIG ROUTES
}
