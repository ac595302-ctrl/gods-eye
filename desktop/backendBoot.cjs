// Isolated utility process: uses only its own desktop configuration/data paths.
require('./diagnostics.cjs').monitorBackend();
// macOS keeps counting memory that the engine freed: this part gives it back (memory/giveback.c). It goes in before the
// server so that every later clean-up profits; without it the app only holds more memory.
if (process.platform === 'darwin' && process.env.GODS_EYE_KEEP_FREED_MEMORY !== '1') {
  const part = { exports: {} };
  try { process.dlopen(part, require('node:path').join(__dirname, 'giveback.node')); globalThis.__godsEyeMemory = part.exports.stats; } catch { /* a build without it */ }
}
if (process.env.GODS_EYE_NODE_MODULES_DIR) {
  process.env.NODE_PATH = process.env.GODS_EYE_NODE_MODULES_DIR;
  require("node:module").Module._initPaths();
}
// The shell's power and heat reports (main.cjs), for src/server/power/backgroundEnergy.ts. Kept here because the first one
// can arrive before the server has loaded.
process.parentPort?.on("message", (event) => {
  if (event?.data?.type === "returned") { process.emit("gods-eye-returned"); return; }
  // Nobody at the computer for five minutes, and back again (main.cjs): quiet-time work need not wait for the page to stop polling.
  if (event?.data?.type === "away") { process.emit("gods-eye-away"); return; }
  if (event?.data?.type === "present") { process.emit("gods-eye-present"); return; }
  // The app has stood behind other programs for five minutes, and in front again (pageRest.cjs).
  if (event?.data?.type === "behind") { process.emit("gods-eye-behind"); return; }
  if (event?.data?.type === "front") { process.emit("gods-eye-front"); return; }
  // Quit chose to finish Neural Map Builds in the background (backgroundBuilds.cjs; src/features/neural-map/server/nodeBuildRoute.ts).
  if (event?.data?.type === "builds-finish") { process.emit("gods-eye-builds-finish", event.data.wait === true); return; }
  if (event?.data?.type !== "power") return;
  globalThis.__godsEyePower = event.data;
  process.emit("gods-eye-power", event.data);
});
require("./server.cjs");
