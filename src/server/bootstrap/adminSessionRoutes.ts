import type { Express, RequestHandler } from 'express';
import { authenticateDeploymentRequest, createDeploymentSession, DEPLOYMENT_SESSION_COOKIE, timingSafeSecretEqual, type DeploymentAuthPolicy } from '../deploymentAuth';

export function registerAdminSessionRoutes(app: Express, { deploymentAuthPolicy, deploymentLoginPage, adminLoginLimiter }: { deploymentAuthPolicy: DeploymentAuthPolicy; deploymentLoginPage(error: boolean): string; adminLoginLimiter: RequestHandler }) {
  // BEGIN PRESERVED ADMIN SESSION ROUTES
  app.get("/auth/admin/login", (req, res) => {
    if (deploymentAuthPolicy.mode === "local" || authenticateDeploymentRequest(req, deploymentAuthPolicy)) {
      return res.redirect(303, "/");
    }
    res.type("html").send(deploymentLoginPage(false));
  });

  app.get("/auth/admin/status", (req, res) => {
    res.json({
      mode: deploymentAuthPolicy.mode,
      authenticated: deploymentAuthPolicy.mode === "local" || Boolean(authenticateDeploymentRequest(req, deploymentAuthPolicy)),
    });
  });

  app.post("/auth/admin/session", adminLoginLimiter, (req, res) => {
    if (deploymentAuthPolicy.mode === "local") {
      return req.accepts("json") ? res.json({ ok: true, mode: "local" }) : res.redirect(303, "/");
    }
    const provided = String(req.body?.token || "");
    if (!timingSafeSecretEqual(provided, deploymentAuthPolicy.adminToken)) {
      if (req.is("application/json") || req.accepts(["json", "html"]) === "json") {
        return res.status(401).json({ error: "Invalid deployment access token" });
      }
      return res.status(401).type("html").send(deploymentLoginPage(true));
    }

    const expiresAt = Date.now() + deploymentAuthPolicy.sessionTtlMs;
    res.cookie(DEPLOYMENT_SESSION_COOKIE, createDeploymentSession(deploymentAuthPolicy.adminToken, expiresAt), {
      httpOnly: true,
      secure: Boolean(deploymentAuthPolicy.publicOrigin?.startsWith("https://") || req.secure),
      sameSite: "strict",
      path: "/",
      maxAge: deploymentAuthPolicy.sessionTtlMs,
    });
    res.setHeader("Cache-Control", "no-store");
    return req.is("application/json") || req.accepts(["json", "html"]) === "json"
      ? res.json({ ok: true, expiresAt })
      : res.redirect(303, "/");
  });

  app.delete("/auth/admin/session", (_req, res) => {
    res.clearCookie(DEPLOYMENT_SESSION_COOKIE, {
      httpOnly: true,
      secure: Boolean(deploymentAuthPolicy.publicOrigin?.startsWith("https://")),
      sameSite: "strict",
      path: "/",
    });
    res.status(204).end();
  });
  // END PRESERVED ADMIN SESSION ROUTES

}
