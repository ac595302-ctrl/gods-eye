const REBRAND_PAIRS: ReadonlyArray<readonly [string, string]> = Object.freeze([
  ['ALCO V4.1', 'ALCO V5'],
  ['V4.1', 'V5'],
  ['alco-v4.1', 'alco-v5'],
  ['v4.1', 'v5'],
]);

/**
 * Pass 1 preserves the audited V4.1 source modules byte-for-byte, then exposes
 * them through an ALCO V5 production identity. The source package is lineage;
 * this rendered text is the new product contract.
 */
export function rebrandAlcoV41Text(value: string): string {
  return REBRAND_PAIRS.reduce(
    (current, [from, to]) => current.replaceAll(from, to),
    String(value || ''),
  );
}
