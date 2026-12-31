let pending: Promise<typeof import('../../../components/modals/ReaderModal')> | undefined;
export function loadReaderModule() {
  if (!pending) pending = import('../../../components/modals/ReaderModal').catch(error => { pending = undefined; throw error; });
  return pending;
}
export function warmReaderModule() { void loadReaderModule().catch(() => undefined); }
