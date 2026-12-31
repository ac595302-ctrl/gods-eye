import type { Express, RequestHandler } from 'express';
import type { Browser } from 'playwright-core';
import type { BrowserLeasePool } from '../../../platform/browser/server/browserLeasePool';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import type { assertSafeExternalUrl as safeUrl } from '../../../platform/network/server/safeExternalFetch';

export interface BrowserReadDependencies {
  expensiveApiLimiter: RequestHandler;
  requireSensitiveRead: RequestHandler;
  assertSafeExternalUrl: typeof safeUrl;
  secureBrowserPool: BrowserLeasePool<Browser>;
}
/** The existing isolated read-only browser, not expanded computer-use authority. */
export function registerBrowserReadRoute(app: Express, deps: BrowserReadDependencies) {
  const { expensiveApiLimiter, requireSensitiveRead, assertSafeExternalUrl, secureBrowserPool } = deps;
  // BEGIN PRESERVED BROWSER READ
  app.post("/api/browser/read", expensiveApiLimiter, requireSensitiveRead, async (req, res) => {
    let context: any;
    let lease: Awaited<ReturnType<typeof secureBrowserPool.acquire>> | undefined;
    const lifetime = createHttpRequestLifetime(req, res);
    const closeContext = () => { void context?.close().catch(() => undefined); };
    lifetime.signal.addEventListener('abort', closeContext, { once: true });
    try {
      const requestedUrl = String(req.body?.url || "").trim();
      if (!requestedUrl) return res.status(400).json({ error: "URL is required" });
      const safeUrl = await assertSafeExternalUrl(requestedUrl);
      lease = await secureBrowserPool.acquire(lifetime.signal);
      lifetime.signal.throwIfAborted();
      const browser = lease.browser;
      context = await browser.newContext({
        acceptDownloads: false,
        bypassCSP: false,
        ignoreHTTPSErrors: false,
        javaScriptEnabled: true,
        serviceWorkers: "block",
        userAgent: "GodsEyeSecureBrowser/1.0 (+read-only research renderer)",
      });
      lifetime.signal.throwIfAborted();
      await context.route("**/*", async (route: any) => {
        const request = route.request();
        const resourceType = request.resourceType();
        if (["image", "media", "font", "websocket"].includes(resourceType)) {
          await route.abort();
          return;
        }
        try {
          await assertSafeExternalUrl(request.url());
          await route.continue();
        } catch {
          await route.abort();
        }
      });
      const page = await context.newPage();
      page.on("dialog", (dialog: any) => dialog.dismiss().catch(() => undefined));
      page.on("popup", (popup: any) => popup.close().catch(() => undefined));
      const response = await page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
      await page.waitForTimeout(750);
      const finalUrl = await assertSafeExternalUrl(page.url());
      const payload = await page.evaluate(`(() => {
        const normalize = (value) => String(value || "").replace(/\\s+/g, " ").trim();
        const headings = Array.from(document.querySelectorAll("h1,h2,h3"))
          .map((element) => normalize(element.textContent || ""))
          .filter(Boolean)
          .slice(0, 40);
        const links = Array.from(document.querySelectorAll("a[href]"))
          .map((element) => ({
            label: normalize(element.textContent || ""),
            url: element.href,
          }))
          .filter((item) => item.label && /^https?:\\/\\//i.test(item.url))
          .slice(0, 120);
        const forms = Array.from(document.querySelectorAll("form")).slice(0, 20).map((form) => ({
          action: form.action,
          method: form.method,
          fields: Array.from(form.querySelectorAll("input,select,textarea"))
            .map((field) => ({
              name: field.name || "",
              type: field.type || field.tagName.toLowerCase(),
              label: (field.getAttribute("aria-label") || field.getAttribute("placeholder") || "").trim(),
            }))
            .filter((field) => field.name || field.label)
            .slice(0, 30),
        }));
        return {
          title: document.title,
          text: normalize(document.body?.innerText || ""),
          headings,
          links,
          forms,
        };
      })()`);
      const safeLinks = [];
      for (const link of payload.links) {
        try {
          safeLinks.push({ ...link, url: await assertSafeExternalUrl(link.url) });
        } catch {}
        if (safeLinks.length >= 80) break;
      }
      const safeForms = [];
      for (const form of payload.forms) {
        try {
          safeForms.push({ ...form, action: await assertSafeExternalUrl(form.action) });
        } catch {
          safeForms.push({ ...form, action: "" });
        }
      }
      res.json({
        url: finalUrl,
        status: response?.status() || null,
        title: String(payload.title || "").slice(0, 500),
        text: String(payload.text || "").slice(0, 80_000),
        headings: payload.headings,
        links: safeLinks,
        forms: safeForms,
        readOnly: true,
        extractionMethod: "isolated-chromium-render",
      });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : "Secure browser failed",
        fallback: "Use scrape_url for static extraction.",
      });
    } finally {
      await context?.close().catch(() => undefined);
      lease?.release();
      lifetime.signal.removeEventListener('abort', closeContext);
      lifetime.dispose();
    }
  });

  // END PRESERVED BROWSER READ
}
