import fs from 'node:fs';
import path from 'node:path';

/** Audit exports must never overwrite an earlier evidence run or the checkout.
 * Resolve the parent first so a symlink cannot disguise a path inside it. */
export function createBaselineOutput(root: string, requested: string | undefined): string {
  if (!requested || !path.isAbsolute(requested)) {
    throw Error('Provide a new, dedicated absolute output directory outside the checkout.');
  }
  const checkout = fs.realpathSync(root);
  const output = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
  const relative = path.relative(checkout, output);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw Error('Audit output must be outside the checkout.');
  }
  // An atomic, nonrecursive mkdir refuses existing directories, files and links.
  fs.mkdirSync(output);
  return output;
}

export function baselineProvenance(file: string): string {
  if (file.startsWith('reference/intel-search-reset/')) {
    return 'inert preserved source; see reference/intel-search-reset/README.md';
  }
  if (['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.lock'].includes(path.basename(file))) {
    return 'generated dependency resolution; review dependency provenance, not authored business logic';
  }
  if (/^(?:dist|node_modules|desktop\/out|vendor)\//.test(file)) {
    return 'generated/vendor path; provenance review required';
  }
  return 'authored or unclassified; semantic review required';
}
