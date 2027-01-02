/**
 * Owns one request per layer/scope inside a mounted MapCore. Overlapping effects
 * share its promise, completed layers resist unrelated-effect refetches, and
 * generation invalidation prevents late network/deferred publications.
 */
export type LiveLayerRequest = {
  signal: AbortSignal;
  generation: number;
  isCurrent: () => boolean;
};

type ActiveRequest<T> = {
  controller: AbortController;
  generation: number;
  promise: Promise<T>;
};

function requestKey(layer: string, scope: string) {
  return `${layer}:${scope}`;
}

export class WorldMapLiveLayerLoader {
  private readonly active = new Map<string, ActiveRequest<unknown>>();
  private readonly generations = new Map<string, number>();
  private readonly failedAt = new Map<string, number>();
  private readonly completedAt = new Map<string, number>();

  /** Disabled layers are never allowed to invoke their producer. */
  run<T>(input: {
    layer: string;
    scope: string;
    enabled: boolean;
    maxAgeMs?: number;
    /** For background sweeps, resume is not an explicit request to retry an outage. */
    retryRequestedAt?: number;
    load: (request: LiveLayerRequest) => Promise<T>;
  }): { generation: number; promise: Promise<T> } | null {
    const key = requestKey(input.layer, input.scope);
    if (!input.enabled) {
      this.cancel(input.layer, input.scope);
      return null;
    }

    const existing = this.active.get(key) as ActiveRequest<T> | undefined;
    if (existing) return { generation: existing.generation, promise: existing.promise };
    const failedAt = this.failedAt.get(key);
    if (failedAt !== undefined && input.retryRequestedAt !== undefined &&
        input.retryRequestedAt <= failedAt && Date.now() - failedAt < 15_000) return null;
    const completedAt = this.completedAt.get(key);
    if (completedAt !== undefined && Date.now() - completedAt < (input.maxAgeMs ?? 4 * 60_000)) return null;

    const generation = (this.generations.get(key) || 0) + 1;
    this.generations.set(key, generation);
    const controller = new AbortController();
    const isCurrent = () => this.generations.get(key) === generation && !controller.signal.aborted;
    const promise = Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return input.load({ signal: controller.signal, generation, isCurrent });
      })
      .then((value) => {
        if (isCurrent()) {
          this.failedAt.delete(key);
          this.completedAt.set(key, Date.now());
        }
        return value;
      }, (error: unknown) => {
        if (input.retryRequestedAt !== undefined && isCurrent() && !(error instanceof Error && error.name === 'AbortError'))
          this.failedAt.set(key, Date.now());
        throw error;
      })
      .finally(() => {
        const current = this.active.get(key);
        if (current?.generation === generation) this.active.delete(key);
      });
    this.active.set(key, { controller, generation, promise });
    return { generation, promise };
  }

  isCurrent(layer: string, scope: string, generation: number) {
    return this.generations.get(requestKey(layer, scope)) === generation;
  }

  cancel(layer: string, scope: string) {
    const key = requestKey(layer, scope);
    const current = this.active.get(key);
    this.active.delete(key);
    this.completedAt.delete(key);
    this.failedAt.delete(key);
    this.generations.set(key, Math.max(current?.generation || 0, this.generations.get(key) || 0) + 1);
    if (current && !current.controller.signal.aborted) current.controller.abort();
  }

  /** A window going out of sight is not a refresh. Abort pending reads but
   * keep the freshness of completed scopes so switching back is inexpensive. */
  suspend(layer?: string) {
    for (const [key, request] of this.active) {
      if (layer && !key.startsWith(layer + ':')) continue;
      this.active.delete(key);
      this.generations.set(key, request.generation + 1);
      request.controller.abort();
    }
  }

  cancelAll() {
    [...new Set([...this.generations.keys(), ...this.active.keys()])].forEach((key) => {
      const [layer, ...scope] = key.split(':');
      this.cancel(layer, scope.join(':'));
    });
  }
}

/** Keep provider payloads bounded before they can become map state. */
export function boundedLayerResults<T>(items: readonly T[], limit: number): T[] {
  return items.slice(0, Math.max(0, limit));
}
