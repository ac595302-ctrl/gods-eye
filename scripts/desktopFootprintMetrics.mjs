// macOS physical footprint, not RSS or virtual address reservations.
export function memoryBytes(value) {
  const match = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*([KMGT])?B?$/i);
  if (!match) return null;
  return Number(match[1]) * 1024 ** ('KMGT'.indexOf((match[2] || '').toUpperCase()) + 1);
}
export function footprintSummary(text) {
  const read = label => memoryBytes(text.match(new RegExp(`^${label}:\\s*(\\S+)`, 'm'))?.[1]);
  return {
    footprintBytes: read('Physical footprint'),
    peakFootprintBytes: read('Physical footprint \\(peak\\)'),
    allocationAttributionIncomplete: /Can't examine|analysis will be incomplete/i.test(text),
  };
}
export function processRole(args) {
  if (/--type=gpu-process\b/.test(args)) return 'gpu';
  if (/--type=renderer\b/.test(args)) return 'renderer';
  if (/--utility-sub-type=node\.mojom\.NodeService\b/.test(args)) return 'backend';
  if (/--utility-sub-type=audio\./.test(args)) return 'audio';
  if (/--utility-sub-type=network\./.test(args)) return 'network';
  return 'main-or-other';
}
