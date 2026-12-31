import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (file: string) => fs.readFileSync(file, 'utf8');
const reader = read('src/features/article-reader/ui/ArticleReader.tsx');
assert.doesNotMatch(reader, /^import .*from '[^']*platform\/ai\/runtime\/(?:aiProvider|aiStreamGenerate)'/m);
assert.match(reader, /import\('..\/..\/..\/platform\/ai\/runtime\/aiProvider'\)/);
assert.match(reader, /const activeIframeHtml = useMemo/);
assert.match(reader, /<ReaderArticleBody/);
// The side panel names a tab once, keeps related records with the analysis, and never lists the open article as related.
assert.match(reader, /<RelatedMemory [^\n]*ownTitle=\{/);
assert.match(reader, /className="reader-related-memory" hidden=\{contextTab!=='analysis'\}/);
assert.match(reader, /\(!nativeReaderAnalysis\|\|contextTab==='analysis'\)&&<div className="reader-context-heading">/);
const body = read('src/features/article-reader/ui/ReaderArticleBody.tsx');
assert.match(body, /React.memo/);
assert.match(body, /useMemo\(\(\) => sanitizeReaderHtml/);
assert.match(read('src/components/modals/GlobalModals.tsx'), /fallback=\{<ReaderOpeningShell windowId=\{id\} \/>\}/);
assert.match(read('src/features/article-reader/runtime/readerKnowledgePacket.ts'), /shared\/aiSchemaTypes/);
const css = read('src/index.css');
assert.doesNotMatch(css.slice(css.indexOf('.sidebar-nav-item::after'), css.indexOf('.sidebar-action-button::before')), /conic-gradient|rotate\(/);
for (const canvas of ['NeuralOverviewCanvas', 'NeuralForceCanvas']) {
  const source = read(`src/features/neural-map/ui/${canvas}.tsx`);
  const disposal = source.slice(source.lastIndexOf('domElement.remove()'));
  assert.match(disposal, /forceContextLoss/, 'The canvas is detached before context retirement.');
}
console.log('Reader HTML/module ownership, full-fill selection and detached GPU retirement contracts passed.');
