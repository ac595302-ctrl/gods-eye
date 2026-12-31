import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/features/global-feed/server/ingestion/unifiedNewsService.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  packages: 'external',
  logLevel: 'silent',
});

test('market news uses Yahoo results and provider thumbnail without a late article fetch', async () => {
  const calls: string[] = [];
  class FixtureYahoo {
    async search(symbol: string,_query:unknown,options:{fetchOptions:{signal:AbortSignal}}) {
      assert.ok(options.fetchOptions.signal instanceof AbortSignal, "Provider reads own a cancellation signal and deadline.");
      calls.push(symbol);
      return { news: [{
        uuid: 'fixture-story',
        title: 'Fixture earnings report',
        link: 'https://finance.example.test/story',
        providerPublishTime: 1_789_000_000,
        publisher: 'Fixture Publisher',
        thumbnail: { resolutions: [
          { tag: 'small', url: 'https://s.yimg.com/zenfs/small' },
          { tag: 'original', url: 'https://s.yimg.com/zenfs/original' },
        ] },
      }] };
    }
  }
  const evaluate = new Function('require', 'module', 'exports', bundle.outputFiles[0].text);
  const module = { exports: {} as typeof import('../src/features/global-feed/server/ingestion/unifiedNewsService') };
  evaluate((id: string) => id === 'yahoo-finance2' ? FixtureYahoo : require(id), module, module.exports);

  const originalFetch = globalThis.fetch;
  const unexpected: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    unexpected.push(String(input));
    throw new Error('Market news must not fetch article pages or fallback feeds after Yahoo succeeds');
  }) as typeof fetch;
  try {
    const first = await module.exports.getMarketNewsFeed('AAPL', 5);
    assert.equal(first.fallbackSource, 'yahoo-finance');
    assert.equal(first.articles.length, 1);
    assert.equal(first.articles[0].image, 'https://s.yimg.com/zenfs/original');
    assert.deepEqual(calls, ['AAPL']);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(unexpected, []);
    assert.equal(first.articles[0].image, 'https://s.yimg.com/zenfs/original');
    const repeated = await module.exports.getMarketNewsFeed('AAPL', 5);
    assert.deepEqual(repeated.articles, first.articles);
    assert.deepEqual(calls, ['AAPL']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('market news cancels the provider transport when its final consumer leaves',async()=>{
  let providerSignal:AbortSignal|undefined;
  class FixtureYahoo {
    search(_symbol:string,_query:unknown,options:{fetchOptions:{signal:AbortSignal}}){
      providerSignal=options.fetchOptions.signal;
      return new Promise((_resolve,reject)=>providerSignal!.addEventListener('abort',()=>reject(providerSignal!.reason),{once:true}));
    }
  }
  const module={exports:{} as typeof import('../src/features/global-feed/server/ingestion/unifiedNewsService')};
  new Function('require','module','exports',bundle.outputFiles[0].text)((id:string)=>id==='yahoo-finance2'?FixtureYahoo:require(id),module,module.exports);
  const controller=new AbortController(),pending=module.exports.getMarketNewsFeed('NVDA',5,controller.signal);
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(providerSignal);controller.abort();await assert.rejects(pending);
  assert.equal(providerSignal.aborted,true,'A cancelled Yahoo read cannot continue behind the active page.');
});
