import { retireOldChatFile } from './coldFileKinds';
import { coldFiles, type ColdFileRun } from '../../platform/memory/server/coldTier/coldFiles';
import { stopTogether } from '../../platform/studio/together/server/togetherRoutes';
import { runArchiveWorker } from '../../platform/memory/server/memoryArchiveWorker';
import { scheduleWalCheckpoints } from '../../platform/memory/server/walCheckpointLane';
import { scheduleStartupCheckpoint } from '../../platform/memory/server/startupCheckpoint';
import { scheduleQuietMaintenance } from '../../platform/memory/server/quietMaintenance';
import { backgroundEnergy } from '../power/backgroundEnergy';
import { countedMemory, scheduleIdleMemory } from '../power/idleMemory';
import { createOperatorPresence, followShellPresence } from '../power/operatorPresence';
import { trimWorldMemoryReads, warmWorldMemoryReads } from '../../platform/memory/server/worldMemoryReadService';
import { releasePageCaches } from '../../platform/process/server/pageCaches';
import { vectorCompactionDiagnostic } from '../../platform/memory/server/embedding/vectorCompactionDiagnostic';
import { compactVectorSpaces } from '../../platform/memory/server/embedding/vectorChunkCompaction';
import { upgradeVectorTables } from '../../platform/memory/server/embedding/vectorTableUpgrade';
import { storageMaintenanceDiagnostic } from '../../platform/memory/server/storage/storageMaintenance';
import { memoryColdTierContext } from '../../platform/memory/server/coldTier/coldTier';
import { getWorkspaceDb } from '../../platform/workspace/server/workspaceStore';
import { stopFlows } from '../../features/automation/server/sharedFlows';
import { saveAlertsBeforeExit } from '../../features/alerts/server/sharedAlerts';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { precompressedAssets } from '../precompressedAssets';
import { runtimeClientDirectory } from '../runtimePaths';
import { requestPathForLog } from '../../features/external-apps/server/oauth/oauthSecurity';
import { closeSafeExternalFetch } from '../../platform/network/server/safeExternalFetch';
import { readerParseService } from '../../features/article-reader/server/parse/service';
import { getIntelRuntimeStore } from '../../platform/memory/server/intelRuntimeStore';
import { releaseNewsCache } from '../../features/global-feed/server/ingestion/unifiedNewsService';
import { releaseSportsCache } from '../../features/global-feed/server/sports/service';
import { releaseVideoReads, stopVideoReads } from '../../features/global-feed/server/video/videoRoutes';
import { releaseRadioLists } from '../../features/global-feed/server/radio/radioRoutes';
import { scheduleArticleRecordConsolidation } from '../../platform/memory/server/articleRecordConsolidation';
import { scheduleArticlePlaceMaintenance } from '../../platform/memory/server/articlePlaceMaintenance';
import { installLoopStallLog, installSlowRequestLog, uiTimingRecord } from './slowRequestLog';
import { installDatabaseReadLog } from '../../platform/process/server/databaseReadLog';
import { lastForegroundActivityAt } from '../foregroundPriority';

type Cache = { clear(): void };
type Clearable = { clearCaches(): void };
type Closable = { close(): unknown };
export async function serveApplication(app: express.Express, { evidenceWatches, analyticsIntakeService, isDevelopment, serverPort, serverHost, secureBrowserPool, gmailMessagesCache, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache, trafficCameraRuntime, stockDeskRuntime, researchService, researchAutomations, connectorStore, worldViewUsageDb, driveBackup, socialFeed, releaseMapMemory }: {
  evidenceWatches: {dispose():void}; analyticsIntakeService: {dispose(): void};
  isDevelopment: boolean; serverPort: number; serverHost: string;
  secureBrowserPool: Closable; gmailMessagesCache: Cache; googleNewsResolvedUrlCache: Cache; publisherArticleResolvedUrlCache: Cache;
  trafficCameraRuntime: Clearable; stockDeskRuntime: Clearable;
  researchService: { dispose(): Promise<void> }; researchAutomations: { dispose(): Promise<void> }; connectorStore: Closable; worldViewUsageDb: Closable;
  driveBackup: { stop(): void }; socialFeed: { stop(): void }; releaseMapMemory(): void;
}) {
  installSlowRequestLog(app as any);
  // While the person is away (the desktop shell says so), an open view's polling does not count as use (operatorPresence.ts).
  const presence = createOperatorPresence();
  // While away, stalls are checked once a second rather than four times (nobody waits on the loop then).
  installLoopStallLog(undefined, 250, { away: presence.isAway });
  installDatabaseReadLog(getWorkspaceDb());
  // Slow openings and slow clicks, for the desktop's local log (platform/navigation/featureOpenTimer.ts, slowActionLog.ts).
  app.post('/api/diagnostics/ui-timing', express.json({ limit: '1kb' }), (req, res) => {
    const record = uiTimingRecord(req.body);
    if (!record) return void res.status(400).json({ error: 'A feature name and its durations are needed.' });
    if (process.env.GODS_EYE_DESKTOP_TOKEN) console.error('[GodsEyeDiagnostic]' + JSON.stringify(record));
    res.status(204).end();
  });
  // BEGIN PRESERVED APPLICATION SERVING AND LIFECYCLE
  // Vite middleware for development
  const httpServer = http.createServer(app);
  if (isDevelopment) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      // Bind HMR to the same HTTP server/port as the app so a second
      // WebSocket listener is not opened on Vite's default 24678.
      // DISABLE_HMR=true stops file watching, so no update is ever sent, but the socket stays on this server's port:
      // with hmr: false Vite still opened 24678, a second test server lost it, and its pages logged "WebSocket closed
      // without opened" (false failures in every spec that requires zero page errors; measured 4 Dec 2026).
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: disableHmr ? null : undefined,
      },
      appType: "spa",
    });
    if (disableHmr) {
      // hmr: false made Vite drop reloads and updates, but it also opened that second port. Keep one port and drop
      // them here with the same rule (connected, ping, custom and error pass): otherwise the dependency optimizer's
      // first-use reload reset test pages mid-spec (node-export lost its construct, 4 Dec 2026).
      for (const environment of Object.values(vite.environments)) {
        const hot = environment.hot as unknown as { send: (...args: unknown[]) => void };
        const send = hot.send.bind(hot);
        hot.send = (...args: unknown[]) => {
          const type = typeof args[0] === 'string' ? 'custom' : (args[0] as { type?: string } | undefined)?.type;
          if (type === 'connected' || type === 'ping' || type === 'custom' || type === 'error') send(...args);
        };
      }
    }

    // Log API requests that fall through to the SPA and explicitly 404 them
    app.use('/api', (req, res) => {
      console.warn('API 404 - Prevented SPA fallback for:', requestPathForLog(req.originalUrl));
      res.status(404).json({ error: 'API route not found' });
    });

    app.use(vite.middlewares);
  } else {
    // Explicitly 404 missing API routes in production before SPA fallback
    app.use('/api', (req, res) => {
      console.warn('API 404 - Prevented SPA fallback for:', requestPathForLog(req.originalUrl));
      res.status(404).json({ error: 'API route not found' });
    });

    const distPath = runtimeClientDirectory();
    app.use(precompressedAssets(distPath));
    app.use(express.static(distPath, {
      etag: true,
      maxAge: "1h",
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          return;
        }
        if (filePath.endsWith("index.html")) {
          res.setHeader("Cache-Control", "no-store");
        }
      },
    }));
    app.get('*', (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = httpServer;
  let articleConsolidation: ReturnType<typeof scheduleArticleRecordConsolidation> | undefined;
  let articlePlaces: ReturnType<typeof scheduleArticlePlaceMaintenance> | undefined;
  let startupCheckpoint: ReturnType<typeof scheduleStartupCheckpoint> | undefined;
  let walCheckpoints: ReturnType<typeof scheduleWalCheckpoints> | undefined;
  let storageMaintenance: ReturnType<typeof scheduleQuietMaintenance> | undefined;
  let lastRequestAt = Date.now();
  server.on('request', () => { lastRequestAt = Date.now(); });
  const quietSince = () => presence.quietSince(lastRequestAt);
  server.listen(serverPort, serverHost, () => {
    console.log(`Server running on http://${serverHost}:${serverPort}`);
    // Durations only, for the desktop's local diagnostics log: where a slow start went.
    if (process.env.GODS_EYE_DESKTOP_TOKEN) {
      const stages = Object.entries({ ...getIntelRuntimeStore().readOpenTimings(), uptimeMs: process.uptime() * 1000 }).map(([stage, ms]) => [stage, Math.round(ms)]);
      console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'backend-boot', ...Object.fromEntries(stages) }));
    }
    articleConsolidation = scheduleArticleRecordConsolidation(getIntelRuntimeStore());
    articlePlaces = scheduleArticlePlaceMaintenance(getIntelRuntimeStore());
    // The first checkpoint after an install copies the blocks the APFS-clone backup shares with this database (22 ms to
    // 126 s, measured on installs). It runs once in the archive worker, after the first quiet moment (bounded by time and
    // WAL growth), and request commits do not take it on the main thread meanwhile. See startupCheckpoint.ts.
    const memoryStore = getIntelRuntimeStore();
    startupCheckpoint = scheduleStartupCheckpoint({
      connection: memoryStore,
      lastActivityAt: quietSince,
      run: (signal) => runArchiveWorker('checkpoint', { databasePath: memoryStore.path }, signal, { timeoutMs: 180_000 }),
      // A failed checkpoint changes nothing (commits checkpoint as before); it is logged so an install does not wait for it.
      onSettled: ({ reason, waitedMs, ranMs, result, error }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'wal-checkpoint', ms: ranMs, waitedMs, reason, ...(error ? { failed: true } : result as object) })); },
    });
    // Every later checkpoint too runs in the worker, once enough has gathered (walCheckpointLane.ts).
    walCheckpoints = scheduleWalCheckpoints({
      connection: memoryStore,
      after: startupCheckpoint.settled,
      lastActivityAt: quietSince,
      viewActivityAt: lastForegroundActivityAt,
      run: (signal, { restart }) => runArchiveWorker('checkpoint', { databasePath: memoryStore.path, restart }, signal, { timeoutMs: 180_000 }),
      // Which step took the time (17 Dec 2026): a restart holds the write lock, so the app thread's commits wait for it.
      onSettled: ({ frames, restart, ranMs, result, error }) => {
        if (!process.env.GODS_EYE_DESKTOP_TOKEN || !(error || ranMs > 2_000)) return;
        const ran = (result || {}) as { checkpointMs?: number; restartMs?: number; restarted?: boolean; log?: number; checkpointed?: number; busy?: number };
        console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'wal-checkpoint', frames, restart, ms: ranMs, ...(error ? { failed: true } : {
          checkpointMs: ran.checkpointMs, restartMs: ran.restartMs, restarted: ran.restarted, log: ran.log, checkpointed: ran.checkpointed, busy: ran.busy }) }));
      },
    });
    // Storage maintenance at quiet moments after the start-up checkpoint, on the app's own connections (the app is
    // single-writer): vector-table compaction (vectorChunkCompaction.ts), then the codec migration of older promotion
    // receipts and, only when the owner turned each on, projection-event retention and one Google Drive cold-tier
    // segment (storage/storageMaintenance.ts, coldTier/coldTier.ts).
    // Short transactions with pauses, bounded per run, rechecked hourly. GODS_EYE_STORAGE_MAINTENANCE=off turns it off.
    if (process.env.GODS_EYE_STORAGE_MAINTENANCE !== 'off') storageMaintenance = scheduleQuietMaintenance({
      after: startupCheckpoint.settled,
      allowed: () => backgroundEnergy() === 'normal',
      lastActivityAt: quietSince,
      run: async (signal) => {
        const upgrade = await upgradeVectorTables(getWorkspaceDb(), { signal });
        const vectors = { ...await compactVectorSpaces(getWorkspaceDb(), { signal }), ...(upgrade.moved || !upgrade.complete ? { upgrade } : {}) };
        let storage: Awaited<ReturnType<typeof memoryStore.runStorageMaintenance>> | undefined, storageError: unknown;
        // Converting per-source graphs writes ~240 KB of WAL per source: during the run request commits skip their
        // automatic checkpoint and the archive worker checkpoints off the main thread every few hundred sources, as at
        // start-up (storage/sourceGraphs.ts). Commit checkpoints come back when the run ends, whatever happened.
        memoryStore.setAutomaticCheckpoint(false);
        try { storage = signal.aborted ? undefined : await memoryStore.runStorageMaintenance({ signal, coldTier: () => memoryColdTierContext(memoryStore),
          checkpoint: () => runArchiveWorker('checkpoint', { databasePath: memoryStore.path, truncate: true }, signal, { timeoutMs: 180_000 }) }); }
        catch (error) { storageError = error; }
        finally { memoryStore.setAutomaticCheckpoint(true); }
        // Chats, pictures and large files that nobody opened for long go to Google Drive, when the owner turned that on.
        let files: ColdFileRun | undefined;
        try { const settings = memoryStore.readStorageSettings(); if (!signal.aborted) files = await coldFiles().run({ on: settings.coldFiles === 'on', afterDays: settings.coldTierAfterDays, signal }); }
        catch (error) { files = { state: 'failed', files: 0, freedBytes: 0, message: error instanceof Error ? error.message : String(error) }; }
        // The one file that held every chat before 27 Dec 2026, kept two weeks for the build before.
        try { retireOldChatFile(); } catch { /* the next run tries again */ }
        // Earlier records get their links and text (fillEarlierRecords), ten at a time with a pause; a person who comes back stops it.
        try { for (let batch = 0; batch < 200 && !signal.aborted; batch++) { if (memoryStore.fillEarlierRecords(10).complete) break; await new Promise((resolve) => setTimeout(resolve, 120)); } }
        catch (error) { storageError ??= error; }
        return { vectors, storage, storageError, files };
      },
      moreWork: ({ vectors, storage }) => vectors.upgrade?.complete === false || vectors.spaces.some((space) => space.action === 'compacted' && space.complete === false)
        || Boolean(storage && (!storage.indexes.complete || !storage.sourceApps.complete || !storage.staging.complete || storage.sourceGraphs === 'skipped' || !storage.sourceGraphs.complete || storage.receipts === 'skipped' || !storage.receipts.complete || storage.savedCopies === 'skipped' || !storage.savedCopies.complete || storage.organizations === 'skipped' || !storage.organizations.complete || storage.sourceCopies === 'skipped' || !storage.sourceCopies.complete || storage.coldJson === 'skipped' || !storage.coldJson.complete || (storage.projectionEvents !== 'off' && !storage.projectionEvents.complete))),
      onSettled: (outcome) => {
        if (!process.env.GODS_EYE_DESKTOP_TOKEN) return;
        const vectorLine = vectorCompactionDiagnostic({ ...outcome, result: outcome.result?.vectors });
        const storageLine = outcome.result ? storageMaintenanceDiagnostic(outcome.result.storage, outcome.result.storageError) : null;
        const files = outcome.result?.files, filesLine = files && (files.files || files.state === 'failed') ? { kind: 'cold-files', ...files } : null;
        for (const line of [vectorLine, storageLine, filesLine]) if (line) console.error('[GodsEyeDiagnostic]' + JSON.stringify(line));
      },
    });
  });

  // The screens opened lately are read once ahead: after start-up, and when the operator comes back (readWarmup.ts).
  const warmReadsTimer = process.env.GODS_EYE_DESKTOP_TOKEN ? setTimeout(warmWorldMemoryReads, 2_500) : undefined;
  warmReadsTimer?.unref?.();
  (process as NodeJS.EventEmitter).on('gods-eye-returned', warmWorldMemoryReads);
  const idleMemory = scheduleIdleMemory({
    lastActivityAt: () => presence.unusedSince(lastRequestAt),
    release: [() => { getWorkspaceDb().pragma('shrink_memory'); }, releasePageCaches, trimWorldMemoryReads, releaseNewsCache, () => releaseVideoReads(app), releaseRadioLists, releaseSportsCache, releaseMapMemory],
    // The caches serve the next click: they go when the person has left, or has not used the app for a quarter of an hour.
    mayRelease: quietForMs => presence.isAway() || quietForMs >= 15 * 60_000,
    // Every trim is logged (at most one in ten minutes): what is still held after it shows what the backend keeps.
    onTrim: ({ ms, freedMB, heldMB }) => { if (process.env.GODS_EYE_DESKTOP_TOKEN) console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'idle-memory', ms, freedMB, heldMB, rssMB: Math.round(process.memoryUsage.rss() / 2 ** 20), ...countedMemory(), reason: presence.isAway() ? 'away' : 'quiet' })); },
  });
  const stopPresence = followShellPresence(presence, process as NodeJS.EventEmitter, () => setImmediate(idleMemory.poll));
  server.on("close", () => {
    idleMemory.stop();
    stopPresence();
    articleConsolidation?.stop();
    articlePlaces?.stop();
    startupCheckpoint?.stop();
    walCheckpoints?.stop();
    storageMaintenance?.stop();
    driveBackup.stop();
    saveAlertsBeforeExit();
    socialFeed.stop();
    stopVideoReads(app);
    void closeSafeExternalFetch().catch(() => console.warn('External transport shutdown did not complete.'));
    evidenceWatches.dispose(); analyticsIntakeService.dispose();
    readerParseService.close();
    void secureBrowserPool.close();
    for (const cache of [gmailMessagesCache, googleNewsResolvedUrlCache, publisherArticleResolvedUrlCache]) cache.clear();
    trafficCameraRuntime.clearCaches();
    stockDeskRuntime.clearCaches();
    void researchService.dispose().catch(() => console.warn('Research engine shutdown did not complete.'));
    void researchAutomations.dispose().catch(() => console.warn('Research automation shutdown did not complete.'));
    connectorStore.close();
    worldViewUsageDb.close();
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down server runtime.`);
    saveAlertsBeforeExit();
    socialFeed.stop();
    stopTogether();
    stopFlows();
    void researchAutomations.dispose().catch(() => console.warn('Research automation shutdown did not complete.'));
    server.close((error) => {
      if (error) {
        console.error("Server shutdown failed:", error);
        process.exit(1);
      }
      process.exit(0);
    });
    setTimeout(() => {
      console.error("Forced shutdown after timeout.");
      process.exit(1);
    }, 5_000).unref();
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  // END PRESERVED APPLICATION SERVING AND LIFECYCLE

}
