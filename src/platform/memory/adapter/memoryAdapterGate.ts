/** The write path's view of the operator's adapter setting, kept tiny so every page that saves can
 * check it without loading the full adapter contract. The adapter client fills it when it loads;
 * the server applies the same rule on ingest whether or not this gate is filled yet. */
let blocks: ReadonlyMap<string, string> = new Map();

export function setMemoryContributionBlocks(next: ReadonlyMap<string, string>) {
  blocks = next;
}

/** The reason a write from this store key or source app is switched off, or null. */
export function memoryContributionBlock(source: string): string | null {
  if (blocks.has(source)) return blocks.get(source) || null;
  // The longest declared key decides, so a part keeps its own setting under a shorter prefix ('' = saving).
  let best = '';
  for (const key of blocks.keys()) if (source.startsWith(`${key}-`) && key.length > best.length) best = key;
  return best ? blocks.get(best) || null : null;
}

/** Sources whose new records the operator lets research models read (Memory settings). Empty until the settings are read. */
let researchReadable: ReadonlySet<string> = new Set();
export function setResearchReadableSources(sources: Iterable<string>) { researchReadable = new Set(sources); }
export function researchModelsMayRead(source: string): boolean {
  if (researchReadable.has(source)) return true;
  for (const key of researchReadable) if (source.startsWith(`${key}-`)) return true;
  return false;
}
