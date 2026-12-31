/** Local settings only. Catalog rows, native credentials and provider payloads never become preferences. */
export interface IntelPluginState {
  enabled: boolean;
  count: number;
}
export interface IntelPluginOption {
  id: string;
  name: string;
  readTools: number;
  /** Representative operations from the allowed inventory, for informed opt-in. */
  readActions?: string[];
}
export interface IntelPluginCatalog extends IntelPluginState {
  ticket: string;
  selected: string[];
  items: IntelPluginOption[];
}
export type IntelPluginChange = { enabled: false } | { enabled: true; ticket: string; selected: string[] };
export interface IntelPluginControl {
  state(): IntelPluginState;
  catalog(signal: AbortSignal): Promise<IntelPluginCatalog>;
  save(change: IntelPluginChange): IntelPluginState;
  /** Opaque, owner-bound generation. Never accepted as a field in a research request. */
  binding(): string | undefined;
}
