import express from 'express';
import {createApplicationRuntime} from './createApplicationRuntime';
import {mountFeatureRoutes} from './mountFeatureRoutes';
import {serveApplication} from './serveApplication';
import {scheduleWorldDatasetIntake} from '../../features/world-map/server/datasets/scheduleWorldDatasetIntake';
import {lastForegroundActivityAt} from '../foregroundPriority';

// Exactly one owned runtime, route mount and lifetime per server process.
const runtime=createApplicationRuntime();
async function startServer() {
  const app = express();
  const lifetime=mountFeatureRoutes(app,runtime);
  await serveApplication(app,lifetime);
  // World Map datasets the owner approved (27 Nov 2026), at quiet moments after start.
  scheduleWorldDatasetIntake(lifetime.worldDatasetIntake,lastForegroundActivityAt);
}

startServer().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
