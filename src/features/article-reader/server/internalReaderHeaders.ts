/** Loopback calls inherit server-held capabilities, never upstream credentials. */
export function internalReaderHeaders(env: Record<string, string | undefined>) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (env.GODS_EYE_DESKTOP_TOKEN) headers['x-gods-eye-desktop'] = env.GODS_EYE_DESKTOP_TOKEN;
  if (env.GODS_EYE_ADMIN_TOKEN) headers['x-gods-eye-admin-token'] = env.GODS_EYE_ADMIN_TOKEN;
  return headers;
}
