const owned = new WeakSet<object>();

/** Only apply to per-node resources created here, never vendor/shared objects. */
export function ownNeuralResource<Resource extends { dispose(): void }>(resource: Resource): Resource {
  if (owned.has(resource)) return resource;
  owned.add(resource);
  const dispose = resource.dispose;
  let disposed = false;
  resource.dispose = function () {
    if (disposed) return;
    disposed = true;
    dispose.call(this);
  };
  return resource;
}
