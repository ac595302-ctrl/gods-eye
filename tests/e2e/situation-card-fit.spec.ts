
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

/** The actual networkless frame, packaged land and paper export. No account,
 * real source, model, clipboard or map provider is required for this fixture. */
test('the situation picture fits 16 by 9 with whole long questions and source titles', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/dashboard/report-studio');
  const cases = [
    { key: 'short', name: 'Harbour watch', question: 'Has the port reopened?', headline: 'An inspection is in progress' },
    { key: 'lagos', name: 'West African ports and the coastal supply route through Lagos',
      question: 'Has access to the terminal reopened to cargo traffic?', headline: 'Freight services resume at the terminal in Lagos' },
    { key: 'regular', name: '海'.repeat(34), question: '地'.repeat(30), headline: '港'.repeat(36) },
    { key: 'medium', name: '地'.repeat(26), question: '海'.repeat(32), headline: '港'.repeat(42) },
    { key: 'max', name: '地'.repeat(80), question: '海'.repeat(200), headline: '港'.repeat(96) },
    { key: 'max-unanswered', name: '地'.repeat(80), question: '海'.repeat(200), headline: '港'.repeat(96) },
    { key: 'latin', name: 'W'.repeat(80), question: 'W'.repeat(200), headline: 'W'.repeat(96) },
    { key: 'headline', name: 'Local traffic', question: 'Is the terminal open?', headline: '港'.repeat(96) },
    { key: 'unanswered', name: 'Harbour', question: 'Has the crossing reopened?', headline: 'Delay reported' },
    { key: 'dateline', name: 'Ferries', question: 'Is service running?', headline: 'Temporary crossing report' },
    { key: 'local', name: 'Harbour', question: 'Is the ferry running?', headline: 'Service has resumed' },
    { key: 'name', name: '地'.repeat(80), question: '', headline: '港'.repeat(96) },
  ];
  for (const item of cases) {
    const proof = await page.evaluate(async ({ key, name, question, headline }) => {
      const { situationCardScene } = await import(/* @vite-ignore */ String('/src/features/world-map/widgets/situationCardScene.tsx'));
      const { scenePicture } = await import(/* @vite-ignore */ String('/src/features/ask-ai/runtime/scenePicture.ts'));
      const stamp = '2026-12-26T09:41:20Z', at = Date.parse(stamp);
      const area = key === 'lagos' ? { north: 55, south: -42, west: -43, east: 68 }
        : key === 'dateline' ? { north: -15, south: -17, west: 178, east: -179 }
        : key === 'local' ? { north: 14.21, south: 14.20, west: 105.12, east: 105.13 }
        : { north: 23, south: 9, west: 104, east: 113 };
      const checked = key === 'dateline' ? 24 : key.endsWith('unanswered') ? 0 : 1;
      const watch = { createdAt: stamp, words: [], question, area,
        ...(question && checked ? { answer: 'unclear', checkedAt: stamp } : {}),
        verified: Array.from({ length: checked }, (_, i) => ({ title: headline, id: 'test-' + i, at: stamp, canonicalArticleId: 'news_article_' + i, canonicalRevisionId: 'news_revision_' + i })) };
      const report = { at, savedCitation: 'C' + (checked + 2), checkedCitations: watch.verified.map((_, i) => 'C' + (i + 1)),
        reported: [{ citation: 'C' + (checked + 1), title: key === 'short' ? 'Terminal inspection due' : key === 'lagos' ? 'Customs issues a new timetable for Lagos' : headline, date: stamp }], totalReported: 12 };
      const scene = situationCardScene({ name, watch, changedAt: at, report });
      const code = scene.split('\n')[1];
      const sources = Array.from({ length: checked + 2 }, (_, i) => 'C' + (i + 1)).map(id => ({ id, provider: 'news', remoteId: id, title: 'Synthetic test' }));
      const { width, height, bytes } = await scenePicture(code, sources, undefined, 960);
      const blob = new Blob([bytes], { type: 'image/png' });
      const preview = await createImageBitmap(blob);
      const actual = [preview.width, preview.height];
      preview.close();
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      const thumb = document.createElement('img');
      thumb.alt = key + ' situation test picture';
      thumb.id = 'card-sample';
      thumb.style.cssText = 'position:fixed;z-index:2147483647;top:0;left:0;width:400px;height:auto';
      thumb.src = 'data:image/png;base64,' + data;
      await thumb.decode();
      document.getElementById(thumb.id)?.remove();
      document.body.append(thumb);
      return { width, height, actual, data };
    }, item);
    const folder = process.env.POSTING_SHOTS;
    if (folder) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(folder + '/card-' + item.key + '.png', Buffer.from(proof.data, 'base64'));
      await page.locator('#card-sample').screenshot({ path: folder + '/sample-' + item.key + '.png' });
    }
    expect.soft([proof.width, proof.height], item.key).toEqual([960, 540]);
    expect.soft(proof.actual, item.key).toEqual([1920, 1080]);
  }
});
