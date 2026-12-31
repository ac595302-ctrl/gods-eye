import assert from 'node:assert/strict';
import { flameReport } from '../scripts/flameGraph.mjs';

const callFrame = (functionName, url = '') => ({ functionName, url, scriptId: '1', lineNumber: 0, columnNumber: 2 });
const profile = {
  nodes: [
    { id: 1, callFrame: callFrame('(root)'), children: [2, 3, 4, 5] },
    { id: 2, callFrame: callFrame('Render <img onerror="x">', 'file://example&source'), children: [6, 7] },
    { id: 3, callFrame: callFrame('(idle)') },
    { id: 4, callFrame: callFrame('(program)') },
    { id: 5, callFrame: callFrame('Fetch') },
    { id: 6, callFrame: callFrame('Compute') },
    { id: 7, callFrame: callFrame('Fetch') },
  ],
  // 8 active samples, 3 idle/program samples and 1 unknown sample. Time deltas
  // differ deliberately to verify that widths and rankings use sample counts.
  samples: [2, 2, 5, 6, 6, 6, 7, 7, 3, 3, 4, 9000],
  timeDeltas: [1, 1, 6000, 1, 1, 1, 1, 1, 1, 1, 1, 1],
};
const allocation = {
  head: {
    callFrame: callFrame('(root)'), selfSize: 0,
    children: [
      { callFrame: callFrame('Allocate'), selfSize: 1024, children: [
        { callFrame: callFrame('Serialize'), selfSize: 3072, children: [] },
      ] },
    ],
  },
  samples: [{ nodeId: 99, size: 99, ordinal: 1 }], // Tree self sizes supply the allocation costs.
};

const html = flameReport([{ label: 'Scenario <script>alert("x")</script>', profile, allocation }]);
const metric = (name, value) => assert.ok(html.includes('<span>' + name + '</span><strong>' + value + '</strong>'));
metric('Active samples', '8');
metric('Idle samples', '2');
metric('Program samples', '1');
metric('Unattributed samples', '1');
metric('All samples', '12');
metric('Sampled allocation bytes', '4.00 KiB (4,096 B)');
assert.ok(html.includes('Scenario &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
assert.ok(html.includes('Render &lt;img onerror=&quot;x&quot;&gt;'));
assert.ok(html.includes('file://example&amp;source:1:3'));
assert.ok(!html.includes('<script>'));
assert.ok(!html.includes('<img'));
assert.ok(html.includes("default-src 'none'"));
assert.match(html, /Inclusive 7 \(87\.5%\)\nSelf 2 \(25\.0%\)/);
assert.match(html, /<strong>Fetch<\/strong><\/td><td>3<\/td><td>37\.5%/);
assert.match(html, /<strong>Compute<\/strong><\/td><td>3<\/td><td>37\.5%/);
assert.match(html, /<strong>Serialize<\/strong><\/td><td>3\.00 KiB \(3,072 B\)<\/td><td>75\.0%/);
assert.equal((html.match(/<svg /g) ?? []).length, 2);
assert.match(html, /width="1050\.00"/);
assert.match(html, /width="1200\.00"/);
assert.ok(!html.includes('<strong>(idle)</strong>'));
assert.ok(!html.includes('<strong>(program)</strong>'));

const fallback = flameReport([{ label: 'Hit counts', profile: {
  nodes: [{ id: 1, hitCount: 4, callFrame: callFrame('Work') }],
} }, { label: 'Empty', profile: { nodes: [], samples: [] } }]);
assert.match(fallback, /Node hit counts \(sample list unavailable\)/);
assert.match(fallback, /<strong>Work<\/strong><\/td><td>4<\/td><td>100\.0%/);
assert.match(fallback, /No positive sampled cost/);
assert.ok(fallback.includes('Empty'));

const deepNodes = Array.from({ length: 1_000 }, (_, index) => ({
  id: index + 1, callFrame: callFrame('Deep ' + index),
  children: index === 999 ? [] : [index + 2],
}));
const deep = flameReport([{ label: 'Deep', profile: { nodes: deepNodes, samples: [1000] } }]);
assert.match(deep, /Showing 36 of 1,000 positive-cost frames/);
assert.equal((deep.match(/<rect /g) ?? []).length, 36);
assert.match(deep, /<strong>Deep 999<\/strong><\/td><td>1<\/td><td>100\.0%/);

const wideNodes = Array.from({ length: 1_000 }, (_, index) => ({
  id: index + 1, callFrame: callFrame('Wide ' + index),
}));
const wide = flameReport([{ label: 'Wide', profile: { nodes: wideNodes, samples: wideNodes.map(node => node.id) } }]);
assert.match(wide, /Showing 420 of 1,000 positive-cost frames/);
assert.match(wide, /Showing 25 of 1,000 distinct sampled functions/);
assert.equal((wide.match(/<rect /g) ?? []).length, 420);
assert.ok(wide.length < 150_000);

const cycle = flameReport([{ label: 'Cycle', profile: { nodes: [
  { id: 1, callFrame: callFrame('A'), children: [2] },
  { id: 2, callFrame: callFrame('B'), children: [1] },
], samples: [1, 2] } }]);
assert.match(cycle, /<span>Active samples<\/span><strong>2<\/strong>/);
assert.equal((cycle.match(/<rect /g) ?? []).length, 2);
console.log('Flame graphs: sample and allocation accounting, escaping, bounds, fallback and cycle handling passed.');
