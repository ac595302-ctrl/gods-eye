/** Display policy, not an SSRF grant. Inline image transport also validates DNS/redirects. */
export function researchOutputUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 4000) return null;
  try {
    const url = new URL(value), host = url.hostname.toLowerCase();
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
      || !host.includes('.') || host.includes(':') || /^[\d.]+$/.test(host)) return null;
    return url.href;
  } catch { return null; }
}
