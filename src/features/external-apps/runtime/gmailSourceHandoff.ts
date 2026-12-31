import type { GmailSelection } from '../../../shared/externalResearch';
/** Ephemeral local return path. Never serialize provider IDs or the operator's question into window state. */
type Handoff = {id:string; mailboxKey?:string; draft?: { selection:GmailSelection; question:string }};
let pending: (Handoff & { targetId:string; expires:number }) | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
export function requestGmailSourceHandoff(targetId:string,id:string,mailboxKey?:string,draft?:Handoff['draft']) {
  clearTimeout(expiry);
  pending = { targetId, id, mailboxKey, ...(draft ? { draft } : {}), expires:Date.now()+30000 };
  expiry = setTimeout(() => { pending = undefined; }, 30000);
  expiry.unref?.();
  window.dispatchEvent(new Event('gmail-source-handoff'));
}
export function consumeGmailSourceHandoff(targetId?:string) {
  if (pending && pending.expires <= Date.now()) pending = undefined;
  if (!pending || pending.targetId !== targetId) return;
  clearTimeout(expiry);
  const { targetId: _, expires: __, ...next } = pending;
  pending = undefined;
  return next;
}
