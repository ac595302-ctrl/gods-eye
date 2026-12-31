import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Icons that at least this many features use share one file. Each icon had a file of its own (149 files), so a feature
 * that opened just after a start waited in line for them behind the server's other work (20 Dec 2026). Icons with fewer
 * users stay where they were: one file for all 291 made the smallest views a third heavier. */
const SHARED_BY = 8;

/** The module paths (`icons/<name>.js`) of the icons that many features use, read from the sources. */
export function sharedIcons(root: string): Set<string> {
  const barrel = fs.readFileSync(path.join(root, 'node_modules/lucide-react/dist/esm/lucide-react.js'), 'utf8');
  const fileOf = new Map<string, string>(), owners = new Map<string, Set<string>>();
  for (const [, names, file] of barrel.matchAll(/export \{([^}]*)\} from '\.\/icons\/([\w-]+)\.js'/g)) for (const [, name] of names.matchAll(/as (\w+)/g)) fileOf.set(name, file);
  const read = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const at = path.join(directory, entry.name);
      if (entry.isDirectory()) { read(at); continue; }
      if (!/\.tsx?$/.test(entry.name)) continue;
      const owner = path.relative(path.join(root, 'src'), at).split(path.sep).slice(0, 2).join('/');
      for (const [, list] of fs.readFileSync(at, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
        for (const part of list.split(',')) {
          const file = fileOf.get(part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]);
          if (file) (owners.get(file) || owners.set(file, new Set()).get(file)!).add(owner);
        }
      }
    }
  };
  read(path.join(root, 'src'));
  return new Set([...owners].filter(([, users]) => users.size >= SHARED_BY).map(([file]) => file));
}

type Chunk = { type: 'chunk'; fileName: string; isEntry: boolean; imports: string[]; dynamicImports: string[]; moduleIds: string[]; viteMetadata?: { importedCss: Set<string> } };

/** Writes `code-ahead.json`: the files that each feature's first opening needs beyond the shell, so the app can put them
 * in the browser's cache while it is at rest (src/platform/navigation/codeAhead.ts). */
export function codeAheadList(): Plugin {
  return {
    name: 'gods-eye-code-ahead', apply: 'build',
    generateBundle: { order: 'post', handler(_options, bundle) {
      const chunks = new Map(Object.values(bundle).filter(item => item.type === 'chunk').map(item => [item.fileName, item as unknown as Chunk]));
      const close = (name: string, seen = new Set<string>()): Set<string> => {
        const chunk = chunks.get(name);
        if (!chunk || seen.has(name)) return seen;
        seen.add(name); for (const next of chunk.imports) close(next, seen);
        return seen;
      };
      const holding = (end: string) => [...chunks.values()].filter(chunk => chunk.moduleIds.some(id => id.endsWith(end))).map(chunk => chunk.fileName);
      const shell = new Set<string>();
      for (const chunk of chunks.values()) if (chunk.isEntry) close(chunk.fileName, shell);
      for (const name of holding('/src/App.tsx')) close(name, shell);
      // What the shell opens, and the drawing part of Neural Map, which its page opens by itself.
      const wanted = new Set<string>();
      for (const name of [...[...shell].flatMap(name => chunks.get(name)!.dynamicImports), ...holding('/src/features/neural-map/ui/NeuralOverviewCanvas.tsx')]) close(name, wanted);
      const files = new Set<string>();
      for (const name of wanted) if (!shell.has(name)) { files.add(name); for (const css of chunks.get(name)!.viteMetadata?.importedCss || []) files.add(css); }
      this.emitFile({ type: 'asset', fileName: 'code-ahead.json', source: JSON.stringify([...files]) });
    } },
  };
}
