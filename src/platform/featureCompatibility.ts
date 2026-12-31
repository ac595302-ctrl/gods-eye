/** Lightweight window labels; do not pull the full capability manifest into
 * shared window/store owners. Historical IDs remain valid saved-data contracts. */
const names: Record<string, string> = {
  dashboard: "Command Center",
  "command-center": "Command Center",
  "neural-map": "Neural Map",
  "world-map": "World Map",
  "intel-search": "Intel Search",
  "global-feed": "Global Feed",
  "flash-wire": "External Apps",
  "external-apps": "External Apps",
  sports: "Global Feed · Sports",
  alco: "Global Feed · Stock Desk",
  "market-terminal": "Global Feed · Stock Desk",
  database: "Unified Memory · Entity Catalog",
  timeline: "Global Feed · Timeline",
  analytics: "Analytics",
  "report-studio": "Report Studio",
  dossier: "Report Studio",
  reader: "Article Reader",
  "gmail-reader": "Gmail Reader",
  settings: "Settings",
  terminal: "Global Feed · Stock Desk",
  tools: "Tactical Tools",
  notepad: "Notepad",
  files: "Unified Files",
  "recycle-bin": "Recycle Bin",
  "predictions": "Predictions",
  alerts: "Alerts",
  lens: "Lens",
  biometric: "Lens",
  echo: "Echo Memos",
  "add-entity": "Add Entity",
};
const oldTitles: Record<string, string[]> = {
  // "Gmail" and "Connections" were set by the Gmail widget and Settings; the window shows every app (owner, 19 Dec 2026).
  "flash-wire": ["flash wire", "flashwire", "external apps", "gmail", "connections"],
  sports: ["sports command", "sports"],
  alco: [
    "$alco terminal",
    "market terminal",
    "alco market terminal",
    "alco terminal",
  ],
  database: ["entity database", "entity catalog", "database", "unified memory"],
  timeline: ["timeline"],
  analytics: ["analytics engine"],
  "report-studio": ["dossier builder", "dossier generator", "dossier", "report studio"],
  dossier: ["dossier builder", "dossier generator", "dossier", "report studio"],
  reader: ["reader", "secure reader", "secure article reader", "secure reader protocol", "unified memory evidence"],
  "gmail-reader": ["mail reader", "gmail secure reader", "gmail reader"],
  settings: ["system configuration", "connection keys"],
  terminal: ["terminal", "legacy terminal", "market terminal"],
  "neural-map": ["neural map / map only", "unified memory graph and entity catalog"],
  "intel-search": ["alco intel search"],
  lens: ["biometric scan", "biometric", "lens"],
  biometric: ["biometric scan", "biometric", "lens"],
  "global-feed": ["global feed monitoring hub"],
  alerts: ["news alerts", "alerts"],
};
export function currentFeatureLabel(id: string, fallback = id) {
  return names[id] || fallback;
}
export function currentWindowTitle(id: string, title: string) {
  const normalizedTitle = title.trim().toLowerCase();
  const currentTitle = currentFeatureLabel(id, title);
  const isDefaultTitle = !normalizedTitle || oldTitles[id]?.includes(normalizedTitle)
    || currentTitle.toLowerCase() === normalizedTitle;
  return isDefaultTitle ? currentTitle : title;
}
