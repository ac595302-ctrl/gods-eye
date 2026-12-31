import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// F-047: the strategies migration moves 'saved_strategies' to 'saved_strategies_v1' and
// deletes the legacy key. Stock Desk's asset view, the automation engine, the AI app-data
// context and the launcher's resume check still read the legacy key, so after the first
// migration they saw no strategies. Every reader now goes through the storage owner.
const values = new Map<string, string>();
Object.assign(globalThis, { localStorage: {
  getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, String(value)),
  removeItem: (key: string) => void values.delete(key), clear: () => values.clear(), key: (index: number) => [...values.keys()][index] ?? null,
  get length() { return values.size; },
} });
const { SAVED_STRATEGIES_STORAGE_KEY, readSavedStrategies } = await import('../src/features/stock-desk/ui/lib/savedStrategiesStorage');

values.set('saved_strategies', JSON.stringify([{ id: 'a', name: 'Momentum' }, { id: 'b', name: 'Mean reversion' }]));
// Read through the storage owner (the retired Sentinel app-data context was one of its readers).
const strategies = () => readSavedStrategies().map((strategy) => strategy.name);
assert.deepEqual(strategies(), ['Momentum', 'Mean reversion'], 'the first read migrates the legacy key');
assert.equal(values.has('saved_strategies'), false);
assert.ok(values.has(SAVED_STRATEGIES_STORAGE_KEY));
assert.deepEqual(strategies(), ['Momentum', 'Mean reversion'], 'later reads still see the migrated strategies');

// No other reader may bypass the owner with the legacy key.
const root = path.resolve('src');
const offenders: string[] = [];
const walk = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
  const file = path.join(dir, entry.name);
  if (entry.isDirectory()) return walk(file);
  if (!/\.(ts|tsx)$/.test(entry.name) || file.endsWith(path.join('lib', 'savedStrategiesStorage.ts'))) return;
  const source = fs.readFileSync(file, 'utf8');
  if (/(getItem|readLocalJson[^(]*)\(\s*['"]saved_strategies['"]/.test(source)) offenders.push(path.relative(root, file));
});
walk(root);
assert.deepEqual(offenders, [], 'saved strategies are read only through savedStrategiesStorage');
const launcher = fs.readFileSync(path.join(root, 'pages', 'LaunchScreen.tsx'), 'utf8');
assert.match(launcher, /SAVED_STRATEGIES_STORAGE_KEY/, 'the launcher resume check sees migrated strategies');
console.log('Saved strategies are read through their storage owner after the legacy-key migration.');
