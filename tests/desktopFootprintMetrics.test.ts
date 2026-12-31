import assert from 'node:assert/strict';
const { footprintSummary, memoryBytes, processRole } = await import('../scripts/desktopFootprintMetrics.mjs');
assert.equal(memoryBytes('1.1G'), 1.1 * 1024 ** 3);
assert.equal(memoryBytes('566.2M'), 566.2 * 1024 ** 2);
assert.equal(memoryBytes('12K'), 12288);
assert.equal(memoryBytes('bad'), null);
assert.equal(memoryBytes(undefined), null);
assert.deepEqual(footprintSummary('Physical footprint: 566.2M\nPhysical footprint (peak): 877.0M\nTOTAL 1.4T\n'), {
  footprintBytes: 566.2 * 1024 ** 2, peakFootprintBytes: 877 * 1024 ** 2, allocationAttributionIncomplete: false,
});
assert.equal(footprintSummary("Can't examine target process\nPhysical footprint: 1.1G").allocationAttributionIncomplete, true);
assert.equal(footprintSummary('RSS 10M').footprintBytes, null);
assert.equal(processRole('Helper --type=gpu-process'), 'gpu');
assert.equal(processRole('Helper --type=utility --utility-sub-type=node.mojom.NodeService'), 'backend');
assert.equal(processRole('Helper --type=renderer'), 'renderer');
console.log('Physical footprint parsing, missing metrics and helper-role attribution passed.');
