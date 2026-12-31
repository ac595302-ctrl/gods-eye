import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const assetsDir = path.join(root, 'dist', 'assets');

const budgets = [
  { pattern: /^App-.*\.js$/, maxKb: 450, label: 'application shell chunk' },
  { pattern: /^ai-runtime.*\.js$/, maxKb: 260, label: 'AI runtime chunks' },
  { pattern: /^app-.*\.js$/, maxKb: 450, label: 'route/app chunks' },
  { pattern: /^prompt-(expert-rag|finance|osint).*\.js$/, maxKb: 420, label: 'prompt/RAG chunks' },
  { pattern: /^vendor-(math|charts|export|three|globe|3d-helpers).*\.js$/, maxKb: 1200, label: 'heavy opt-in vendor chunks' },
  { pattern: /^vendor-.*\.js$/, maxKb: 700, label: 'general vendor chunks' },
  { pattern: /^index-.*\.js$/, maxKb: 700, label: 'entry chunks' },
];

if (!fs.existsSync(assetsDir)) {
  console.error('dist/assets does not exist. Run npm run build first.');
  process.exit(1);
}

const files = fs.readdirSync(assetsDir).filter((file) => file.endsWith('.js'));
const violations = [];
const observed = files
  .map((file) => {
    const sizeKb = fs.statSync(path.join(assetsDir, file)).size / 1024;
    const budget = budgets.find((item) => item.pattern.test(file));
    if (budget && sizeKb > budget.maxKb) {
      violations.push({ file, sizeKb, budget });
    }
    return { file, sizeKb, budget: budget?.label || 'unbudgeted' };
  })
  .sort((left, right) => right.sizeKb - left.sizeKb);

console.log('Largest JS chunks:');
observed.slice(0, 18).forEach((item) => {
  console.log(`- ${item.file}: ${item.sizeKb.toFixed(1)} KB (${item.budget})`);
});

if (violations.length) {
  console.error('\nPerformance budget violations:');
  violations.forEach((item) => {
    console.error(`- ${item.file}: ${item.sizeKb.toFixed(1)} KB > ${item.budget.maxKb} KB (${item.budget.label})`);
  });
  process.exit(1);
}

console.log('\nPerformance budgets passed.');
