/** Bookkeeping only: server idempotency/admission authority remains unchanged. */
export function retireUnloadedProjectionRevisions(live:Set<string>,...registries:Set<string>[]){
 for(const registry of registries)for(const revision of registry)if(!live.has(revision))registry.delete(revision);
}
