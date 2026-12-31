import { getQuotes, type Quote, type MarketPurpose } from './api';

type QuoteMapRequest = {
  controller: AbortController;
  promise: Promise<Record<string, Quote>>;
  consumers: Set<symbol>;
  settled: boolean;
};

const quoteMapInflight = new Map<string, QuoteMapRequest>();

export function acquireQuoteMapRequest(cacheKey: string, symbols: string[], signal: AbortSignal, purpose: MarketPurpose='research') {
  cacheKey=purpose+':'+cacheKey;
  signal.throwIfAborted();
  let request = quoteMapInflight.get(cacheKey);
  if (request?.controller.signal.aborted) {
    quoteMapInflight.delete(cacheKey);
    request = undefined;
  }
  if (!request) {
    const controller = new AbortController();
    const created: QuoteMapRequest = {
      controller,
      promise: Promise.resolve({}),
      consumers: new Set(),
      settled: false,
    };
    created.promise = getQuotes(symbols, controller.signal, purpose).finally(() => {
      created.settled = true;
      if (quoteMapInflight.get(cacheKey) === created) quoteMapInflight.delete(cacheKey);
    });
    quoteMapInflight.set(cacheKey, created);
    request = created;
  }

  const ownedRequest = request;
  const token = Symbol('alco-quote-map-consumer');
  ownedRequest.consumers.add(token);
  return new Promise<Record<string, Quote>>((resolve, reject) => {
    let settled = false;
    const release = () => {
      signal.removeEventListener('abort', onAbort);
      ownedRequest.consumers.delete(token);
      if (!ownedRequest.settled && ownedRequest.consumers.size === 0) {
        ownedRequest.controller.abort(new DOMException('No ALCO quote consumers remain.', 'AbortError'));
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      release();
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    ownedRequest.promise.then((quotes) => {
      if (settled) return;
      settled = true;
      release();
      resolve(quotes);
    }, (error) => {
      if (settled) return;
      settled = true;
      release();
      reject(error);
    });
  });
}
