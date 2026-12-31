import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { BrowserContext, Locator, Page } from 'playwright-core';
import type { BrowserAccountProfile, BrowserCapability, BrowserLiveSession } from '../../../types/intelRuntime';
import type { IntelRuntimeStore } from '../../memory/server/intelRuntimeStore';
import { godsEyeDataPath } from '../../../server/dataDirectory';
import { windowsBrowserPaths } from './windowsBrowsers';

type Provider = Exclude<BrowserAccountProfile['provider'], 'social'>;

type ProviderAdapter = {
  startUrl: string;
  composerSelectors: string[];
  sendSelectors: string[];
  assistantSelectors: string[];
  stopSelectors: string[];
  loginSignals: string[];
  captchaSignals: string[];
  newChatSelectors: string[];
};

const ADAPTERS: Record<Provider, ProviderAdapter> = {
  chatgpt: {
    startUrl: 'https://chatgpt.com/',
    composerSelectors: ['#prompt-textarea', '[contenteditable="true"][data-placeholder]', 'textarea[placeholder*="Message"]'],
    sendSelectors: ['button[data-testid="send-button"]', 'button[aria-label*="Send"]'],
    assistantSelectors: ['[data-message-author-role="assistant"]', '[data-testid^="conversation-turn-"] .markdown'],
    stopSelectors: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop"]'],
    loginSignals: ['button[data-testid="login-button"]', 'a[href*="/auth/login"]'],
    captchaSignals: ['iframe[src*="captcha"]', '[data-testid*="captcha"]'],
    newChatSelectors: ['a[data-testid="create-new-chat-button"]', 'a[href="/"]', 'button[aria-label*="New chat"]'],
  },
  gemini: {
    startUrl: 'https://gemini.google.com/app',
    composerSelectors: ['rich-textarea .ql-editor', '[contenteditable="true"][role="textbox"]', 'textarea'],
    sendSelectors: ['button[aria-label*="Send message"]', 'button.send-button', 'button[type="submit"]'],
    assistantSelectors: ['message-content', '.model-response-text', '[data-test-id="response"]'],
    stopSelectors: ['button[aria-label*="Stop"]', 'button.stop-button'],
    loginSignals: ['a[href*="accounts.google.com"]', 'button[aria-label*="Sign in"]'],
    captchaSignals: ['iframe[src*="recaptcha"]', '[data-captcha-enabled="true"]'],
    newChatSelectors: ['a[aria-label*="New chat"]', 'button[aria-label*="New chat"]', '.new-chat-button'],
  },
  grok: {
    startUrl: 'https://grok.com/',
    composerSelectors: ['textarea', '[contenteditable="true"][role="textbox"]'],
    sendSelectors: ['button[type="submit"]', 'button[aria-label*="Send"]'],
    assistantSelectors: ['[data-testid="assistant-message"]', '[data-message-author-role="assistant"]', '.message-bubble.markdown'],
    stopSelectors: ['button[aria-label*="Stop"]', 'button[data-testid*="stop"]'],
    loginSignals: ['a[href*="login"]', 'button:has-text("Sign in")'],
    captchaSignals: ['iframe[src*="captcha"]', '[class*="captcha"]'],
    newChatSelectors: ['a[href="/"]', 'button[aria-label*="New chat"]'],
  },
};

const DISALLOWED_ACTION_WORDS = /\b(post|publish|message|dm|follow|unfollow|like|react|purchase|buy|checkout|transfer|delete account|change password)\b/i;

function hash(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function requireCapability(profile: BrowserAccountProfile, capability: BrowserCapability) {
  if (!profile.capabilities.includes(capability)) {
    throw Object.assign(new Error(`Browser profile ${profile.label} does not grant ${capability}.`), { statusCode: 403 });
  }
}

function requireReadCapability(profile: BrowserAccountProfile) {
  if (!profile.capabilities.includes('public_read') && !profile.capabilities.includes('authenticated_read')) {
    throw Object.assign(new Error(`Browser profile ${profile.label} does not grant read access.`), { statusCode: 403 });
  }
}

function allowedUrl(profile: BrowserAccountProfile, value: string) {
  const url = new URL(value);
  return profile.allowedOrigins.some((origin) => url.origin === new URL(origin).origin);
}

function blockedUrlKey(value: string) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value;
  }
}

type ActiveBrowserSession = {
  profile: BrowserAccountProfile;
  context: BrowserContext;
  page: Page;
  leaseToken: string;
  owner: string;
  mode: BrowserLiveSession['mode'];
  runId?: string | null;
  taskId?: string | null;
  startedAt: string;
  updatedAt: string;
};

type NativeBrowserSession = {
  profile: BrowserAccountProfile;
  process: ChildProcess;
  leaseToken: string;
  url: string;
  startedAt: string;
  updatedAt: string;
};

/**
 * Playwright launch defaults the account browser leaves out (F-310, 7 Dec 2026). Its defaults use a mock keychain and a
 * plain password store, so a signed-in profile's cookies and saved passwords would not be protected by the operator's
 * keychain. The account browser keeps them with the system keychain like an ordinary Chrome profile. Changed before any
 * account was signed in through it, so no stored login needs a migration.
 */
export const BROKER_IGNORED_DEFAULT_ARGS = Object.freeze(['--enable-automation', '--use-mock-keychain', '--password-store=basic']);

/** The little the account browser gets. A browser window on Linux does not start without the display's own variables. */
export function browserEnvironment(profileDirectory: string, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = { HOME: source.HOME || profileDirectory, PATH: source.PATH || '/usr/bin:/bin', LANG: source.LANG || 'en_US.UTF-8', TMPDIR: source.TMPDIR || '/tmp' };
  for (const key of ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) if (source[key]) env[key] = source[key]!;
  return env;
}

export class BrowserAccountBroker {
  private activeSessions = new Map<string, ActiveBrowserSession>();
  private nativeSessions = new Map<string, NativeBrowserSession>();
  private sentPromptHashes = new Set<string>();
  private blockedNavigationUrls = new Set<string>();

  constructor(private store: IntelRuntimeStore) {}

  private rememberPromptHash(promptHash: string) {
    this.sentPromptHashes.add(promptHash);
    if (this.sentPromptHashes.size > 10_000) {
      this.sentPromptHashes = new Set([...this.sentPromptHashes].slice(-5_000));
    }
  }

  private async executablePath() {
    const { chromium } = await import('playwright-core');
    const configured = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim();
    const candidates = [
      configured,
      process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '',
      process.platform === 'darwin' ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' : '',
      process.platform === 'linux' ? '/usr/bin/google-chrome' : '',
      process.platform === 'linux' ? '/usr/bin/chromium' : '',
      ...windowsBrowserPaths(),
      chromium.executablePath(),
    ].filter(Boolean) as string[];
    const executable = candidates.find((candidate) => fs.existsSync(candidate));
    if (!executable) throw new Error('No Chromium executable is available for the browser-account broker.');
    return executable;
  }

  private async launch(profile: BrowserAccountProfile, headless = false) {
    const { chromium } = await import('playwright-core');
    return chromium.launchPersistentContext(profile.profileDirectory, {
      executablePath: await this.executablePath(),
      headless,
      chromiumSandbox: true,
      ignoreDefaultArgs: [...BROKER_IGNORED_DEFAULT_ARGS],
      env: browserEnvironment(profile.profileDirectory),
      viewport: { width: 1440, height: 960 },
      acceptDownloads: false,
      args: [
        '--disable-background-networking',
        '--disable-default-apps',
        '--disable-extensions',
        '--disable-sync',
        '--no-first-run',
      ],
    });
  }

  private registerSession(input: Omit<ActiveBrowserSession, 'startedAt' | 'updatedAt'>) {
    const now = new Date().toISOString();
    const session: ActiveBrowserSession = { ...input, startedAt: now, updatedAt: now };
    this.activeSessions.set(input.profile.id, session);
    return session;
  }

  private async snapshot(session: ActiveBrowserSession): Promise<BrowserLiveSession> {
    return {
      profileId: session.profile.id,
      provider: session.profile.provider,
      label: session.profile.label,
      mode: session.mode,
      owner: session.owner,
      runId: session.runId || null,
      taskId: session.taskId || null,
      url: session.page.url(),
      title: await session.page.title().catch(() => ''),
      startedAt: session.startedAt,
      updatedAt: session.updatedAt,
    };
  }

  async listLiveSessions() {
    const sessions: BrowserLiveSession[] = [];
    for (const [profileId, session] of this.activeSessions) {
      if (session.context.pages().length === 0) {
        this.activeSessions.delete(profileId);
        this.store.releaseBrowserProfile(profileId, session.leaseToken, 'ready');
        continue;
      }
      sessions.push(await this.snapshot(session));
    }
    for (const session of this.nativeSessions.values()) {
      sessions.push({
        profileId: session.profile.id,
        provider: session.profile.provider,
        label: session.profile.label,
        mode: 'native',
        owner: 'local-operator',
        runId: null,
        taskId: null,
        url: session.url,
        title: 'Native Chrome — operator control',
        startedAt: session.startedAt,
        updatedAt: session.updatedAt,
      });
    }
    return sessions;
  }

  private nativeSnapshot(session: NativeBrowserSession): BrowserLiveSession {
    return {
      profileId: session.profile.id,
      provider: session.profile.provider,
      label: session.profile.label,
      mode: 'native',
      owner: 'local-operator',
      runId: null,
      taskId: null,
      url: session.url,
      title: 'Native Chrome — operator control',
      startedAt: session.startedAt,
      updatedAt: session.updatedAt,
    };
  }

  async openNative(profileId: string, newTab = false) {
    const profile = this.store.getBrowserProfile(profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    if (profile.provider === 'social') throw Object.assign(new Error('A social browser requires an explicit site adapter.'), { statusCode: 400 });
    if (this.activeSessions.has(profileId)) {
      throw Object.assign(new Error('Release the controlled browser before opening this profile in native mode.'), { statusCode: 409 });
    }
    const existing = this.nativeSessions.get(profileId);
    const executablePath = await this.executablePath();
    const startUrl = ADAPTERS[profile.provider].startUrl;
    if (existing) {
      if (newTab) {
        const child = spawn(executablePath, [`--user-data-dir=${profile.profileDirectory}`, startUrl], {
          detached: false,
          stdio: 'ignore',
          env: browserEnvironment(profile.profileDirectory),
        });
        child.unref();
      }
      existing.updatedAt = new Date().toISOString();
      return this.nativeSnapshot(existing);
    }

    const leased = this.store.acquireBrowserProfile(profile.id, `native:${profile.id}`, 86_400);
    if (!leased?.leaseToken) throw Object.assign(new Error('Browser profile is already leased by another worker.'), { statusCode: 409 });
    const child = spawn(executablePath, [`--user-data-dir=${profile.profileDirectory}`, '--no-first-run', startUrl], {
      detached: false,
      stdio: 'ignore',
      env: browserEnvironment(profile.profileDirectory),
    });
    const now = new Date().toISOString();
    const session: NativeBrowserSession = { profile: leased, process: child, leaseToken: leased.leaseToken, url: startUrl, startedAt: now, updatedAt: now };
    this.nativeSessions.set(profile.id, session);
    child.once('exit', () => {
      const current = this.nativeSessions.get(profile.id);
      if (current !== session) return;
      this.nativeSessions.delete(profile.id);
      this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'ready');
    });
    child.once('error', (error) => {
      const current = this.nativeSessions.get(profile.id);
      if (current !== session) return;
      this.nativeSessions.delete(profile.id);
      this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'error', error.message);
    });
    return this.nativeSnapshot(session);
  }

  async beginSetup(profileId: string) {
    const profile = this.store.getBrowserProfile(profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    if (profile.provider === 'social') throw Object.assign(new Error('Generic social setup requires an explicit allowed origin.'), { statusCode: 400 });
    const session = await this.openNative(profileId, false);
    return { profile: this.store.getBrowserProfile(profileId), active: true, url: session.url, session };
  }

  async finishSetup(profileId: string) {
    const profile = this.store.getBrowserProfile(profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    const native = this.nativeSessions.get(profileId);
    if (native) {
      native.process.kill('SIGTERM');
      this.nativeSessions.delete(profileId);
      return this.store.releaseBrowserProfile(profileId, native.leaseToken, 'ready');
    }
    const setup = this.activeSessions.get(profileId);
    if (!setup) throw Object.assign(new Error('No setup window is active for this profile.'), { statusCode: 409 });
    const page = setup.page;
    const ready = await this.findVisible(page, ADAPTERS[profile.provider as Provider].composerSelectors, 1_500).then(Boolean);
    await setup.context.close();
    this.activeSessions.delete(profileId);
    return this.store.releaseBrowserProfile(profileId, setup.leaseToken, ready ? 'ready' : 'reauth_required', ready ? undefined : 'Provider composer was not found after setup.');
  }

  async testProfile(profileId: string) {
    const profile = this.store.getBrowserProfile(profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    if (profile.provider === 'social') throw Object.assign(new Error('Generic social profile testing requires a site adapter.'), { statusCode: 400 });
    const leased = this.store.acquireBrowserProfile(profile.id, `health:${profile.id}`, 120);
    if (!leased?.leaseToken) throw Object.assign(new Error('Browser profile is already leased.'), { statusCode: 409 });
    let context: BrowserContext | null = null;
    try {
      context = await this.launch(leased, true);
      const page = context.pages()[0] || await context.newPage();
      await page.goto(ADAPTERS[profile.provider].startUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      const ready = Boolean(await this.findVisible(page, ADAPTERS[profile.provider].composerSelectors, 8_000));
      this.store.saveBrowserAdapterHealth({
        provider: profile.provider,
        selectorVersion: '2026-06-provider-adapters-v1',
        layoutFingerprint: hash(`${page.url()}:${await page.title().catch(() => '')}`),
        status: ready ? 'healthy' : 'degraded',
        consecutiveFailures: ready ? 0 : 1,
        checks: { loginState: ready, composer: ready, modelLabel: true, submission: false, stableCompletion: false, citationExtraction: false },
        lastCheckedAt: new Date().toISOString(),
        lastError: ready ? null : 'Provider composer was not found during health check.',
      });
      const result = this.store.releaseBrowserProfile(profile.id, leased.leaseToken, ready ? 'ready' : 'reauth_required', ready ? undefined : 'Provider composer was not found during health check.');
      return { profile: result, ready, url: page.url() };
    } catch (error) {
      this.store.saveBrowserAdapterHealth({
        provider: profile.provider,
        selectorVersion: '2026-06-provider-adapters-v1',
        layoutFingerprint: null,
        status: 'degraded',
        consecutiveFailures: 1,
        checks: { loginState: false, composer: false, modelLabel: false, submission: false, stableCompletion: false, citationExtraction: false },
        lastCheckedAt: new Date().toISOString(),
        lastError: error instanceof Error ? error.message : String(error),
      });
      this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'error', error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      await context?.close().catch(() => undefined);
    }
  }

  async disconnect(profileId: string) {
    const native = this.nativeSessions.get(profileId);
    if (native) native.process.kill('SIGTERM');
    this.nativeSessions.delete(profileId);
    const setup = this.activeSessions.get(profileId);
    if (setup) await setup.context.close().catch(() => undefined);
    this.activeSessions.delete(profileId);
    const profile = this.store.disconnectBrowserProfile(profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    return profile;
  }

  async openManual(profileId: string, newTab = false) {
    const profile = this.store.getBrowserProfile(profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    if (profile.provider === 'social') throw Object.assign(new Error('A social browser requires an explicit site adapter.'), { statusCode: 400 });
    const existing = this.activeSessions.get(profileId);
    if (existing) {
      if (newTab) {
        const page = await existing.context.newPage();
        await page.goto(ADAPTERS[profile.provider].startUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        existing.page = page;
      }
      existing.mode = 'takeover';
      existing.updatedAt = new Date().toISOString();
      await existing.page.bringToFront();
      return this.snapshot(existing);
    }

    const leased = this.store.acquireBrowserProfile(profile.id, `manual:${profile.id}`, 86_400);
    if (!leased?.leaseToken) throw Object.assign(new Error('Browser profile is already leased by another worker.'), { statusCode: 409 });
    let context: BrowserContext | null = null;
    try {
      context = await this.launch(leased, false);
      const page = context.pages()[0] || await context.newPage();
      await page.goto(ADAPTERS[profile.provider].startUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      const session = this.registerSession({ profile: leased, context, page, leaseToken: leased.leaseToken, owner: `manual:${profile.id}`, mode: 'manual' });
      await page.bringToFront();
      return this.snapshot(session);
    } catch (error) {
      await context?.close().catch(() => undefined);
      this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'error', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async takeOver(profileId: string) {
    const native = this.nativeSessions.get(profileId);
    if (native) return this.nativeSnapshot(native);
    const session = this.activeSessions.get(profileId);
    if (!session) return this.openManual(profileId, false);
    session.mode = 'takeover';
    session.owner = 'local-operator';
    session.updatedAt = new Date().toISOString();
    await session.page.bringToFront();
    return this.snapshot(session);
  }

  async captureLiveScreenshot(profileId: string) {
    if (this.nativeSessions.has(profileId)) {
      throw Object.assign(new Error('Native operator browsers are intentionally not captured. Use the visible Chrome window directly.'), { statusCode: 409 });
    }
    const session = this.activeSessions.get(profileId);
    if (!session) throw Object.assign(new Error('No live browser session exists for this profile.'), { statusCode: 404 });
    session.updatedAt = new Date().toISOString();
    return session.page.screenshot({ type: 'png', fullPage: false });
  }

  async releaseLiveSession(profileId: string) {
    const native = this.nativeSessions.get(profileId);
    if (native) {
      native.process.kill('SIGTERM');
      this.nativeSessions.delete(profileId);
      return this.store.releaseBrowserProfile(profileId, native.leaseToken, 'ready');
    }
    const session = this.activeSessions.get(profileId);
    if (!session) throw Object.assign(new Error('No live browser session exists for this profile.'), { statusCode: 404 });
    await session.context.close().catch(() => undefined);
    this.activeSessions.delete(profileId);
    return this.store.releaseBrowserProfile(profileId, session.leaseToken, 'ready');
  }

  private async getOrOpenPrimitiveSession(profile: BrowserAccountProfile, startUrl?: string) {
    if (this.nativeSessions.has(profile.id)) {
      throw Object.assign(new Error('Native operator browsers cannot be controlled by primitive actions.'), { statusCode: 409 });
    }
    const existing = this.activeSessions.get(profile.id);
    if (existing) return existing;
    const leased = this.store.acquireBrowserProfile(profile.id, `primitive:${profile.id}`, 86_400);
    if (!leased?.leaseToken) throw Object.assign(new Error('Browser profile is already leased by another worker.'), { statusCode: 409 });
    let context: BrowserContext | null = null;
    try {
      context = await this.launch(leased, false);
      const page = context.pages()[0] || await context.newPage();
      const initialUrl = startUrl
        || (leased.provider === 'social' ? leased.allowedOrigins[0] : ADAPTERS[leased.provider as Provider].startUrl);
      if (initialUrl) await page.goto(initialUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      return this.registerSession({
        profile: leased,
        context,
        page,
        leaseToken: leased.leaseToken,
        owner: `primitive:${profile.id}`,
        mode: 'manual',
      });
    } catch (error) {
      await context?.close().catch(() => undefined);
      this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'error', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  async executeReadOnlyPrimitive(input: {
    profileId: string;
    action: 'navigate' | 'click' | 'scroll' | 'extract';
    url?: string;
    selector?: string;
    direction?: 'up' | 'down';
    pixels?: number;
  }) {
    const profile = this.store.getBrowserProfile(input.profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    requireReadCapability(profile);
    const targetUrl = input.url ? new URL(input.url).toString() : undefined;
    if (targetUrl) {
      const blockedKey = blockedUrlKey(targetUrl);
      if (this.blockedNavigationUrls.has(blockedKey)) {
        throw Object.assign(new Error(`Navigation target is blocklisted after a prior allowlist failure: ${targetUrl}`), { statusCode: 403 });
      }
    }
    if (targetUrl && !allowedUrl(profile, targetUrl)) throw Object.assign(new Error(`Navigation target is outside the profile allowlist: ${targetUrl}`), { statusCode: 403 });
    const session = await this.getOrOpenPrimitiveSession(profile, targetUrl);
    const page = session.page;

    if (input.action === 'navigate') {
      if (!targetUrl) throw Object.assign(new Error('A URL is required for navigate.'), { statusCode: 400 });
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (!allowedUrl(session.profile, page.url())) {
        this.blockedNavigationUrls.add(blockedUrlKey(page.url()));
        throw Object.assign(new Error(`Browser left its allowed origins: ${page.url()}`), { statusCode: 403 });
      }
    } else if (input.action === 'click') {
      if (!input.selector) throw Object.assign(new Error('A selector is required for click.'), { statusCode: 400 });
      const locator = page.locator(input.selector).first();
      if (!await locator.isVisible().catch(() => false)) throw Object.assign(new Error('Click target is not visible.'), { statusCode: 404 });
      const label = (await locator.innerText().catch(() => '')).trim();
      const href = await locator.evaluate((element) => {
        const anchor = element.closest('a[href]') as HTMLAnchorElement | null;
        return anchor?.href || '';
      }).catch(() => '');
      if (DISALLOWED_ACTION_WORDS.test(label) || DISALLOWED_ACTION_WORDS.test(String(href))) {
        throw Object.assign(new Error('Blocked read-only primitive click because it appears to perform an external write or account mutation.'), { statusCode: 403 });
      }
      if (href && !allowedUrl(session.profile, href)) throw Object.assign(new Error(`Click target leaves the profile allowlist: ${href}`), { statusCode: 403 });
      await locator.click({ timeout: 5_000 });
      if (!allowedUrl(session.profile, page.url())) throw Object.assign(new Error(`Browser left its allowed origins: ${page.url()}`), { statusCode: 403 });
    } else if (input.action === 'scroll') {
      const pixels = Math.max(100, Math.min(3_000, Number(input.pixels || 800)));
      await page.mouse.wheel(0, input.direction === 'up' ? -pixels : pixels);
    } else if (input.action !== 'extract') {
      throw Object.assign(new Error('Unsupported browser primitive action.'), { statusCode: 400 });
    }

    session.updatedAt = new Date().toISOString();
    const text = (await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 12_000);
    const links = await page.locator('a[href]').evaluateAll((anchors) => anchors.slice(0, 100).map((anchor) => ({
      title: (anchor.textContent || '').trim().slice(0, 200),
      url: (anchor as HTMLAnchorElement).href,
    })).filter((item) => /^https?:\/\//i.test(item.url))).catch(() => []);
    return {
      session: await this.snapshot(session),
      action: input.action,
      url: page.url(),
      title: await page.title().catch(() => ''),
      text,
      links,
    };
  }

  async executeProviderPrompt(input: {
    profileId: string;
    runId: string;
    taskId?: string;
    prompt: string;
    expectedOutput: string;
    requestedModelLabel?: string;
    timeoutSec?: number;
    captureScreenshot?: boolean;
  }) {
    const profile = this.store.getBrowserProfile(input.profileId);
    if (!profile) throw Object.assign(new Error('Browser profile not found.'), { statusCode: 404 });
    if (profile.provider === 'social') throw Object.assign(new Error('Provider prompts require a ChatGPT, Gemini, or Grok profile.'), { statusCode: 400 });
    requireCapability(profile, 'authenticated_read');
    requireCapability(profile, 'provider_prompt_send');
    if (DISALLOWED_ACTION_WORDS.test(input.expectedOutput)) {
      throw Object.assign(new Error('The requested browser task appears to require a blocked external-write capability.'), { statusCode: 403 });
    }

    const promptHash = hash(`${profile.id}:${input.prompt}`);
    if (this.sentPromptHashes.has(promptHash)) {
      throw Object.assign(new Error('Duplicate provider prompt blocked by the browser broker.'), { statusCode: 409 });
    }
    const promptAttempt = this.store.beginBrowserPromptAttempt({
      profileId: profile.id,
      runId: input.runId,
      taskId: input.taskId || null,
      promptHash,
      idempotencyKey: `${profile.id}:${promptHash}`,
    });
    const leased = this.store.acquireBrowserProfile(profile.id, `browser:${input.runId}:${input.taskId || 'task'}`, Math.max(120, input.timeoutSec || 600));
    if (!leased?.leaseToken) {
      this.store.finishBrowserPromptAttempt(promptAttempt.idempotencyKey, 'failed');
      throw Object.assign(new Error('Browser profile is already leased by another task.'), { statusCode: 409 });
    }

    const adapter = ADAPTERS[profile.provider];
    const trace: Array<Record<string, unknown>> = [];
    let context: BrowserContext | null = null;
    let preserveForTakeover = false;
    let promptSubmitted = false;
    const started = Date.now();
    try {
      context = await this.launch(leased, process.env.INTEL_BROWSER_HEADLESS === '1');
      const page = context.pages()[0] || await context.newPage();
      const liveSession = this.registerSession({
        profile: leased,
        context,
        page,
        leaseToken: leased.leaseToken,
        owner: `browser:${input.runId}:${input.taskId || 'task'}`,
        mode: 'worker',
        runId: input.runId,
        taskId: input.taskId || null,
      });
      if (!allowedUrl(leased, page.url()) || page.url() === 'about:blank') {
        await page.goto(adapter.startUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      }
      trace.push({ action: 'navigate', url: page.url(), at: new Date().toISOString() });
      if (!allowedUrl(leased, page.url())) throw new Error(`Provider redirected outside its allowlist: ${page.url()}`);
      if (await this.findVisible(page, adapter.captchaSignals, 1_000)) {
        throw Object.assign(new Error('Human verification is required in the provider profile.'), { code: 'AWAITING_USER' });
      }
      const composer = await this.findVisible(page, adapter.composerSelectors, 10_000);
      if (!composer) throw Object.assign(new Error('Provider composer was not found; sign-in may have expired.'), { code: 'REAUTH_REQUIRED' });

      let selectedModelLabel: string | null = null;
      if (input.requestedModelLabel) {
        selectedModelLabel = await this.selectModel(page, input.requestedModelLabel);
        trace.push({ action: 'model_select', requested: input.requestedModelLabel, selected: selectedModelLabel, at: new Date().toISOString() });
        if (!selectedModelLabel) throw new Error(`Requested model menu option was not found: ${input.requestedModelLabel}`);
      }

      const assistantBefore = await this.countMatches(page, adapter.assistantSelectors);
      await composer.click();
      const tag = await composer.evaluate((element) => element.tagName.toLowerCase());
      if (tag === 'textarea' || tag === 'input') await composer.fill(input.prompt);
      else {
        await composer.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => undefined);
        await composer.fill(input.prompt).catch(async () => composer.pressSequentially(input.prompt));
      }
      trace.push({ action: 'prompt_fill', promptHash, chars: input.prompt.length, at: new Date().toISOString() });

      const send = await this.findVisible(page, adapter.sendSelectors, 5_000);
      if (!send) throw new Error('Provider send control was not found.');
      this.rememberPromptHash(promptHash);
      await send.click();
      promptSubmitted = true;
      trace.push({ action: 'prompt_send', promptHash, at: new Date().toISOString() });

      const output = await this.waitForStableAssistant(profile.id, page, adapter, assistantBefore, Math.max(60, input.timeoutSec || 600) * 1_000);
      const modelLabelAfter = input.requestedModelLabel ? await this.readModelLabel(page) : null;
      if (selectedModelLabel && modelLabelAfter && !modelLabelAfter.toLowerCase().includes(selectedModelLabel.toLowerCase()) && !selectedModelLabel.toLowerCase().includes(modelLabelAfter.toLowerCase())) {
        throw new Error(`Provider model changed during execution (${selectedModelLabel} → ${modelLabelAfter}). Correct the selection before resuming.`);
      }
      const links = await this.extractLinks(page, adapter.assistantSelectors);
      let screenshotPath: string | undefined;
      if (input.captureScreenshot) {
        const screenshotDir = godsEyeDataPath('intel-browser-artifacts', input.runId);
        fs.mkdirSync(screenshotDir, { recursive: true, mode: 0o700 });
        screenshotPath = path.join(screenshotDir, `${input.taskId || crypto.randomUUID()}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: false });
      }
      trace.push({ action: 'capture', outputChars: output.length, links: links.length, screenshotPath, at: new Date().toISOString() });
      this.activeSessions.delete(profile.id);
      this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'ready');
      this.store.finishBrowserPromptAttempt(promptAttempt.idempotencyKey, 'completed');
      return {
        provider: profile.provider,
        profileId: profile.id,
        promptHash,
        modelLabel: modelLabelAfter || selectedModelLabel || input.requestedModelLabel || null,
        output,
        links,
        finalUrl: page.url(),
        screenshotPath,
        durationMs: Date.now() - started,
        trace,
      };
    } catch (error: any) {
      const takeover = error?.code === 'TAKEOVER';
      const awaitingUser = error?.code === 'AWAITING_USER';
      const reauth = error?.code === 'REAUTH_REQUIRED';
      preserveForTakeover = takeover || awaitingUser || reauth;
      const live = this.activeSessions.get(profile.id);
      if (preserveForTakeover && live) {
        live.mode = 'takeover';
        live.owner = 'local-operator';
        live.updatedAt = new Date().toISOString();
        await live.page.bringToFront().catch(() => undefined);
      } else {
        this.activeSessions.delete(profile.id);
        this.store.releaseBrowserProfile(profile.id, leased.leaseToken, 'error', error instanceof Error ? error.message : String(error));
      }
      this.store.finishBrowserPromptAttempt(promptAttempt.idempotencyKey, promptSubmitted ? 'completed' : 'failed');
      throw error;
    } finally {
      if (!preserveForTakeover) await context?.close().catch(() => undefined);
    }
  }

  private async findVisible(page: Page, selectors: string[], timeoutMs: number): Promise<Locator | null> {
    const deadline = Date.now() + timeoutMs;
    do {
      for (const selector of selectors) {
        const locator = page.locator(selector).last();
        if (await locator.isVisible().catch(() => false)) return locator;
      }
      await page.waitForTimeout(250);
    } while (Date.now() < deadline);
    return null;
  }

  private async countMatches(page: Page, selectors: string[]) {
    let max = 0;
    for (const selector of selectors) max = Math.max(max, await page.locator(selector).count().catch(() => 0));
    return max;
  }

  private async selectModel(page: Page, requestedLabel: string) {
    const menuButtons = [
      page.getByRole('button', { name: /model/i }),
      page.locator('button[data-testid*="model"]'),
      page.locator('button[aria-haspopup="menu"]'),
    ];
    for (const button of menuButtons) {
      const candidate = button.first();
      if (!await candidate.isVisible().catch(() => false)) continue;
      await candidate.click().catch(() => undefined);
      const option = page.getByText(requestedLabel, { exact: false }).last();
      if (await option.isVisible().catch(() => false)) {
        const selectedLabel = (await option.innerText().catch(() => requestedLabel)).trim() || requestedLabel;
        await option.click();
        return selectedLabel;
      }
    }
    return null;
  }

  private async readModelLabel(page: Page) {
    const candidates = [
      page.locator('button[data-testid*="model"]').first(),
      page.getByRole('button', { name: /model/i }).first(),
      page.locator('button[aria-haspopup="menu"]').first(),
    ];
    for (const candidate of candidates) {
      if (!await candidate.isVisible().catch(() => false)) continue;
      const label = (await candidate.innerText().catch(() => '')).trim();
      if (label) return label;
    }
    return null;
  }

  private async waitForStableAssistant(profileId: string, page: Page, adapter: ProviderAdapter, before: number, timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    let prior = '';
    let stable = 0;
    while (Date.now() < deadline) {
      if (this.activeSessions.get(profileId)?.mode === 'takeover') {
        throw Object.assign(new Error('Operator took over the provider browser.'), { code: 'TAKEOVER', statusCode: 409 });
      }
      if (await this.findVisible(page, adapter.captchaSignals, 250)) throw Object.assign(new Error('Human verification interrupted the provider task.'), { code: 'AWAITING_USER' });
      for (const selector of adapter.assistantSelectors) {
        const messages = page.locator(selector);
        const count = await messages.count().catch(() => 0);
        if (count <= before && !count) continue;
        const text = (await messages.last().innerText().catch(() => '')).trim();
        if (!text) continue;
        const stopVisible = Boolean(await this.findVisible(page, adapter.stopSelectors, 200));
        if (text === prior && !stopVisible) stable += 1;
        else stable = 0;
        prior = text;
        if (stable >= 3) return text;
      }
      await page.waitForTimeout(1_500);
    }
    throw Object.assign(new Error('Provider response did not reach a stable completed state before timeout.'), { code: 'TIMEOUT' });
  }

  private async extractLinks(page: Page, selectors: string[]) {
    for (const selector of selectors) {
      const message = page.locator(selector).last();
      if (!await message.isVisible().catch(() => false)) continue;
      return message.locator('a[href]').evaluateAll((anchors) => anchors.slice(0, 50).map((anchor) => ({
        title: (anchor.textContent || '').trim(),
        url: (anchor as HTMLAnchorElement).href,
      })).filter((item) => /^https?:\/\//i.test(item.url)));
    }
    return [];
  }
}
