import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ResearchExtension } from '../../../../shared/externalResearch';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const safeText = (value: unknown, fallback: string, max = 160) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : fallback;
async function smallJson(file: string) {
  if ((await stat(file)).size > 256 * 1024) throw new Error('Oversized catalog');
  return object(JSON.parse(await readFile(file, 'utf8')));
}

/** Cached manifests are not proof of installation, enablement, or cloud auth. */
export async function cachedCodexPlugins(nativeHome: string, signal: AbortSignal): Promise<ResearchExtension[]> {
  const result = new Map<string, ResearchExtension>();
  let visited = 0;
  const walk = async (directory: string, depth: number) => {
    if (signal.aborted || depth > 3 || ++visited > 1200 || result.size >= 200) return;
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); } catch { return; }
    for (const filename of ['plugin.json', '.codex-plugin/plugin.json']) {
      try {
        const metadata = await smallJson(path.join(directory, filename));
        const id = safeText(metadata.name, path.basename(path.dirname(directory)));
        const display = object(metadata.interface);
        result.set(id, { id: `plugin:${id}`, name: safeText(display.displayName, id), description: safeText(metadata.description, 'Cached native plugin package.', 500), kind: 'plugin', state: 'cached', callable: false });
        return;
      } catch { /* Not a package root. */ }
    }
    for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith('.')) await walk(path.join(directory, entry.name), depth + 1);
  };
  await walk(path.join(nativeHome, 'plugins', 'cache'), 0);
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Read only display metadata; never return commands, env, URLs, or credentials. */
export async function openCodeConfiguredExtensions(configDirectory: string, signal: AbortSignal): Promise<ResearchExtension[]> {
  const result = new Map<string, ResearchExtension>();
  if (signal.aborted) return [];
  for (const filename of ['opencode.json', 'opencode.jsonc']) {
    try {
      const config = await smallJson(path.join(configDirectory, filename));
      const plugins = Array.isArray(config.plugin) ? config.plugin : [];
      for (const item of plugins.slice(0, 100)) {
        if (typeof item !== 'string' || !/^(@[a-z0-9_-]+\/)?[a-z0-9_.-]+(@[a-z0-9_.-]+)?$/i.test(item)) continue;
        result.set(`plugin:${item}`, { id: `plugin:${item}`, name: item.slice(0, 160), description: 'Configured in native OpenCode. Not loaded into the restricted research runtime.', kind: 'plugin', state: 'configured', callable: false });
      }
      for (const [name] of Object.entries(object(config.mcp)).slice(0, 100)) {
        const safeName = safeText(name, 'MCP server');
        result.set(`mcp:${safeName}`, { id: `mcp:${safeName}`, name: safeName, description: 'Configured MCP server. Credentials and execution settings stay native; gateway bridging is required before use here.', kind: 'mcp', state: 'configured', callable: false });
      }
    } catch { /* JSONC with comments is not guessed or executed. */ }
  }
  return [...result.values()];
}
