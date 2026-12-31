/** Only construct NPR's official text mirror from a verified NPR story URL. */
export function nprTextUrlForArticle(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || !['npr.org', 'www.npr.org'].includes(url.hostname)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 4 || !/^20\d{2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1]) || !/^\d{1,2}$/.test(parts[2])) return null;
    const id = parts[3];
    return /^(?:(?:nx|g)-s1-\d{4,12}|\d{6,12})$/.test(id) ? `https://text.npr.org/${id}` : null;
  } catch { return null; }
}
