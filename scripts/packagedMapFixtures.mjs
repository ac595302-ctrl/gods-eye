import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import ts from 'typescript';

export const noticeLayers = ['airRestrictions', 'seaRestrictions'];
export const source = 'https://synthetic.example/notice';

// A response shaped like a retained observation. No assertion about the
// coverage, accuracy, availability or permissions of a live notice source.
export function syntheticNotice(layer, now = Date.now()) {
  if (!noticeLayers.includes(layer)) throw Error('Unsupported synthetic notice layer');
  const air = layer === 'airRestrictions';
  const date = offset => new Date(now + offset * 3_600_000).toISOString();
  const snapshot = { kind: layer, data: { stale: false, rows: [{
    id: 'fixture-' + layer, kind: air ? 'air-restriction' : 'sea-warning',
    title: air ? 'Synthetic flight restriction' : 'Synthetic maritime warning',
    url: source, issuer: 'Synthetic notice authority', area: 'Synthetic test waters',
    scope: 'Synthetic exercise for designated operators only.',
    starts: date(-1), ends: date(1), rings: [[-84, 21, -82, 21, -82, 23, -84, 23, -84, 21]],
    geometrySource: source
  }] } };
  return { version: 1, objectId: 'synthetic-record-' + layer, sourceId: 'synthetic-source-' + layer,
    versionId: 'fixture-v1', name: air ? 'Synthetic air source' : 'Synthetic maritime source',
    credit: 'Synthetic qualification fixture', source, terms: source, method: 'Fixture only',
    coverage: 'Synthetic example only · partial coverage', readAt: date(0), state: 'current',
    digest: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    history: [{ at: date(0), count: 1 }], snapshot };
}

// Reuse the browser suites' self-contained map fixtures. TypeScript's plain
// emission preserves library.toString() as a self-contained browser script;
// loaders that inject name helpers into classes do not.
export async function browserMapFixture(file) {
  const url = new URL('../tests/e2e/helpers/' + file + '.ts', import.meta.url);
  const source = await fs.readFile(url, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 }
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
}
