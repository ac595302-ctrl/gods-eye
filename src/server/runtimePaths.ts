import path from "node:path";
/** Release resources, configuration and mutable data have distinct owners. */
export function runtimeResourceDirectory(env = process.env) {
  return path.resolve(env.GODS_EYE_RESOURCE_DIR || process.cwd());
}
export function runtimeClientDirectory(env = process.env) {
  return path.resolve(
    env.GODS_EYE_CLIENT_DIST_DIR ||
      path.join(runtimeResourceDirectory(env), "dist"),
  );
}
export function runtimeEnvironmentDirectory(env = process.env) {
  return path.resolve(env.GODS_EYE_ENV_DIR || process.cwd());
}
