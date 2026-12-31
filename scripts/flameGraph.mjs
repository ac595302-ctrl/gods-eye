// Developer-only, offline rendering of Chrome DevTools sampling profiles.
const MAX_SCENARIOS = 24;
const MAX_NODES = 50_000;
const MAX_SAMPLES = 1_000_000;
const MAX_FRAMES = 420;
const MAX_DEPTH = 36;
const RANK_LIMIT = 25;
const WIDTH = 1200;
const ROW_HEIGHT = 22;

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
function boundedText(value, limit) {
  const input = String(value ?? '');
  return input.length > limit ? input.slice(0, limit - 1) + '…' : input;
}
const integer = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const number = value => value.toLocaleString('en-US');
const percent = (value, total) => total ? (value / total * 100).toFixed(1) + '%' : '0.0%';
function bytes(value) {
  if (value < 1024) return number(value) + ' B';
  const exponent = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return (value / (1024 ** exponent)).toFixed(2) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][exponent] + ' (' + number(value) + ' B)';
}
function frame(source) {
  const data = source?.callFrame ?? {};
  const name = boundedText(data.functionName || '(anonymous)', 180);
  const url = boundedText(data.url, 300);
  const line = Number.isSafeInteger(data.lineNumber) && data.lineNumber >= 0 ? data.lineNumber + 1 : null;
  const column = Number.isSafeInteger(data.columnNumber) && data.columnNumber >= 0 ? data.columnNumber + 1 : null;
  const location = url ? url + (line === null ? '' : ':' + line + (column === null ? '' : ':' + column)) : '';
  return {
    name, location,
    key: JSON.stringify([data.functionName, data.url, data.scriptId, data.lineNumber, data.columnNumber]),
    self: 0, total: 0, children: [],
  };
}

function cpuTree(profile) {
  if (!Array.isArray(profile?.nodes)) return { error: 'CPU profile unavailable.' };
  if (profile.nodes.length > MAX_NODES || (profile.samples?.length ?? 0) > MAX_SAMPLES) {
    return { error: 'CPU profile exceeds the report input limit.' };
  }
  const indexed = new Map();
  for (const node of profile.nodes) {
    if (node && !indexed.has(node.id)) indexed.set(node.id, { source: node, item: frame(node) });
  }
  let idle = 0;
  let program = 0;
  let unknown = 0;
  const addSamples = (record, count) => {
    if (!record) unknown += count;
    else if (record.source.callFrame?.functionName === '(idle)') idle += count;
    else if (record.source.callFrame?.functionName === '(program)') program += count;
    else record.item.self += count;
  };
  const hasSamples = Array.isArray(profile.samples);
  if (hasSamples) {
    for (const sampleId of profile.samples) addSamples(indexed.get(sampleId), 1);
  } else {
    for (const record of indexed.values()) addSamples(record, integer(record.source.hitCount));
  }

  // Attach each node at most once, including disjoint roots or malformed cycles.
  const referenced = new Set();
  for (const { source } of indexed.values()) {
    for (const childId of source.children ?? []) referenced.add(childId);
  }
  const roots = [];
  const visited = new Set();
  for (const start of [...indexed.keys()].filter(id => !referenced.has(id)).concat([...indexed.keys()])) {
    if (visited.has(start)) continue;
    roots.push(indexed.get(start).item);
    const stack = [start];
    visited.add(start);
    while (stack.length) {
      const { source, item } = indexed.get(stack.pop());
      for (const childId of source.children ?? []) {
        if (!indexed.has(childId) || visited.has(childId)) continue;
        visited.add(childId);
        item.children.push(indexed.get(childId).item);
        stack.push(childId);
      }
    }
  }
  const summary = hasSamples ? 'Recorded CPU samples' : 'Node hit counts (sample list unavailable)';
  return {
    roots, summary, idle, program, unknown, kind: 'cpu',
  };
}

function heapTree(allocation) {
  if (!allocation?.head) return { error: 'Sampled allocation profile unavailable.' };
  const head = frame(allocation.head);
  const stack = [{ source: allocation.head, item: head }];
  const seen = new Set([allocation.head]);
  while (stack.length) {
    const { source, item } = stack.pop();
    item.self = integer(source.selfSize);
    for (const child of source.children ?? []) {
      if (!child || seen.has(child)) continue;
      if (seen.size >= MAX_NODES) return { error: 'Allocation profile exceeds the report input limit.' };
      seen.add(child);
      const childItem = frame(child);
      item.children.push(childItem);
      stack.push({ source: child, item: childItem });
    }
  }
  return { roots: [head], kind: 'heap' };
}

function totalTree(roots) {
  const ordered = [];
  const stack = [...roots];
  while (stack.length) {
    const node = stack.pop();
    ordered.push(node);
    stack.push(...node.children);
  }
  const ranked = new Map();
  let positiveNodes = 0;
  for (let index = ordered.length - 1; index >= 0; index--) {
    const node = ordered[index];
    node.total = node.children.reduce((total, child) => total + child.total, node.self);
    if (node.total > 0) positiveNodes++;
    if (node.self > 0) {
      const entry = ranked.get(node.key);
      if (entry) entry.self += node.self;
      else ranked.set(node.key, { name: node.name, location: node.location, self: node.self });
    }
  }
  return {
    total: roots.reduce((total, node) => total + node.total, 0),
    positiveNodes,
    ranked: [...ranked.values()].sort((a, b) => b.self - a.self),
  };
}
function color(name, kind, depth) {
  let hash = 0;
  for (const char of name) hash = Math.imul(hash, 31) + char.charCodeAt(0) | 0;
  const hue = kind === 'cpu' ? 12 + (hash >>> 0) % 40 : 166 + (hash >>> 0) % 48;
  return 'hsl(' + hue + ' 67% ' + (58 + depth % 4 * 3) + '%)';
}
function graph(roots, total, kind) {
  // Lay out breadth-first to preserve broad paths before deeper detail.
  const queue = [];
  const appendLevel = (children, x, depth) => {
    let cursor = x;
    for (const node of children.filter(node => node.total > 0).sort((a, b) => b.total - a.total)) {
      const width = node.total / total * WIDTH;
      if (width >= 0.7) queue.push({ node, x: cursor, width, depth });
      cursor += width;
    }
  };
  appendLevel(roots, 0, 0);
  const frames = [];
  let maxDepth = 0;
  for (let index = 0; index < queue.length && frames.length < MAX_FRAMES; index++) {
    const entry = queue[index];
    frames.push(entry);
    maxDepth = Math.max(maxDepth, entry.depth);
    if (entry.depth + 1 < MAX_DEPTH) appendLevel(entry.node.children, entry.x, entry.depth + 1);
  }
  const value = kind === 'cpu' ? number : bytes;
  const height = (maxDepth + 1) * ROW_HEIGHT;
  const elements = frames.map(({ node, x, width, depth }) => {
    const y = height - (depth + 1) * ROW_HEIGHT;
    const label = boundedText(node.name, Math.max(1, Math.floor((width - 8) / 6.6)));
    const title = node.name + (node.location ? '\n' + node.location : '')
      + '\nInclusive ' + value(node.total) + ' (' + percent(node.total, total) + ')'
      + '\nSelf ' + value(node.self) + ' (' + percent(node.self, total) + ')';
    const rect = '<rect x="' + x.toFixed(2) + '" y="' + y + '" width="' + width.toFixed(2) + '" height="21" rx="2" fill="' + color(node.name, kind, depth) + '"/>';
    const labelElement = width > 35 ? '<text x="' + (x + 4).toFixed(2) + '" y="' + (y + 14) + '">' + escapeHtml(label) + '</text>' : '';
    return '<g><title>' + escapeHtml(title) + '</title>' + rect + labelElement + '</g>';
  });
  return {
    count: frames.length,
    html: '<div class="plot"><svg role="img" aria-label="'
      + (kind === 'cpu' ? 'CPU sample count flame graph' : 'Sampled allocation byte flame graph')
      + '" viewBox="0 0 ' + WIDTH + ' ' + height + '" xmlns="http://www.w3.org/2000/svg">'
      + elements.join('') + '</svg></div>',
  };
}

function ranking(ranked, total, kind) {
  const value = kind === 'cpu' ? number : bytes;
  const rows = ranked.slice(0, RANK_LIMIT).map(entry => '<tr><td><strong>' + escapeHtml(entry.name) + '</strong>'
    + (entry.location ? '<span class="location">' + escapeHtml(entry.location) + '</span>' : '')
    + '</td><td>' + value(entry.self) + '</td><td>' + percent(entry.self, total) + '</td></tr>').join('');
  return '<h4>Ranked self cost</h4><table><thead><tr><th>Function / source</th><th>'
    + (kind === 'cpu' ? 'Self samples' : 'Self sampled bytes')
    + '</th><th>Share</th></tr></thead><tbody>' + rows + '</tbody></table>'
    + (ranked.length > RANK_LIMIT ? '<p class="note">Showing ' + RANK_LIMIT + ' of ' + number(ranked.length) + ' distinct sampled functions.</p>' : '');
}

function metric(name, value) {
  return '<div class="metric"><span>' + escapeHtml(name) + '</span><strong>' + escapeHtml(value) + '</strong></div>';
}
function section(tree, kind) {
  const cpu = kind === 'cpu';
  const title = cpu ? 'CPU activity' : 'Sampled JavaScript allocations';
  const intro = '<h3>' + title + '</h3>';
  if (tree.error) return '<div class="panel">' + intro + '<p class="note">' + tree.error + '</p></div>';
  const { total, positiveNodes, ranked } = totalTree(tree.roots);
  const summary = cpu
    ? metric('Active samples', number(total)) + metric('Idle samples', number(tree.idle))
      + metric('Program samples', number(tree.program)) + metric('Unattributed samples', number(tree.unknown))
      + metric('All samples', number(total + tree.idle + tree.program + tree.unknown))
    : metric('Sampled allocation bytes', bytes(total));
  const description = cpu
    ? tree.summary + '. Width and share use active sample counts, excluding idle, program and unattributed samples. Sample counts are not elapsed time.'
    : 'Width and share use the sampling heap profile’s node self sizes. These sampled allocation bytes reflect the sampling profiler’s scope and are not physical memory or a retained-heap measurement.';
  let detail = '<p class="note">No positive sampled cost in this profile.</p>';
  if (total > 0) {
    const rendered = graph(tree.roots, total, kind);
    detail = rendered.html + '<p class="note">Inclusive cost includes descendants. Self cost is attributed directly to the frame. Hover a frame for exact values.'
      + (positiveNodes > rendered.count ? ' Showing ' + number(rendered.count) + ' of ' + number(positiveNodes) + ' positive-cost frames; narrow, deep or excess frames are omitted from the drawing.' : '')
      + '</p>' + ranking(ranked, total, kind);
  }
  return '<div class="panel">' + intro + '<div class="metrics">' + summary + '</div>'
    + '<p class="note">' + description + '</p>' + detail + '</div>';
}

export function flameReport(entries) {
  const shown = entries.slice(0, MAX_SCENARIOS);
  const links = shown.map((entry,i) => '<a href="#trace-'+i+'">'+escapeHtml(boundedText(entry.label,80))+'</a>').join('');
  const scenarios = shown.map((entry,i) =>
    '<section id="trace-'+i+'"><h2>' + escapeHtml(boundedText(entry.label, 220)) + '</h2>'
    + section(cpuTree(entry.profile), 'cpu')
    + (entry.allocation ? section(heapTree(entry.allocation), 'heap') : '')
    + '</section>').join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>God's Eye · JavaScript flame graphs</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#e3e9f0;background:#11161f;font:14px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:1440px;margin:0 auto;padding:32px clamp(16px,4vw,48px) 56px}
header{border-bottom:1px solid #2f3a4a;padding-bottom:20px;margin-bottom:28px}h1,h2,h3,h4{margin:0;line-height:1.2}
h1{font-size:27px;letter-spacing:-.035em}h2{font-size:21px;margin-bottom:14px;overflow-wrap:anywhere}h3{font-size:17px;margin-bottom:16px}h4{font-size:15px;margin:20px 0 10px}
header p,.note{color:#aebdce;margin:10px 0 14px;font-size:13px}.note:last-child{margin-bottom:0}
section+section{margin-top:40px}.panel{background:#181f2a;border:1px solid #2f3a4a;border-radius:10px;padding:20px;margin-bottom:16px}
.metrics{display:flex;flex-wrap:wrap;gap:10px}.metric{background:#101720;border:1px solid #2b3646;border-radius:7px;padding:10px 15px;min-width:138px}
.metric span,.location{display:block;color:#aebdce;font-size:12px}.metric strong{font:600 21px/1.4 ui-monospace,monospace;color:#f4f8fc}
.plot{overflow-x:auto;display:block;margin:18px 0;background:#101720;border:1px solid #2b3646;padding:8px;border-radius:6px}
svg{display:block;width:100%;min-width:760px;height:auto}svg text{font:10px ui-monospace,monospace;fill:#15202a;pointer-events:none}
svg g:hover rect{stroke:#fff;stroke-width:1.5}table{width:100%;border-collapse:collapse;table-layout:fixed}th{text-align:left;font-size:12px;color:#aebdce;font-weight:500}
td,th{border-bottom:1px solid #2b3646;padding:10px 8px}th:first-child{width:64%}td:not(:first-child),th:not(:first-child){text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
td:first-child{overflow-wrap:anywhere}.location{margin-top:3px;font-family:ui-monospace,monospace}tbody tr:last-child td{border-bottom:0}
nav{display:flex;flex-wrap:wrap;gap:7px}nav a{background:#182636;color:#ade6ff;text-decoration:none;padding:6px 10px;border-radius:6px;overflow-wrap:anywhere}nav a:hover,nav a:focus{background:#224568}section{scroll-margin-top:18px}
</style>
</head>
<body><main><header><h1>JavaScript flame graphs</h1><p>God's Eye developer profiling · Wider frames represent higher sampled cost.</p><nav aria-label="Jump to profile">${links}</nav></header>
${scenarios || '<p class="note">No profile scenarios supplied.</p>'}
${entries.length > MAX_SCENARIOS ? '<p class="note">Showing ' + MAX_SCENARIOS + ' of ' + number(entries.length) + ' scenarios.</p>' : ''}
</main></body></html>`;
}
