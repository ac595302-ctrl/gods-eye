import type { AppNotificationFeature } from "../../store/useNotificationStore";
const labels: Record<AppNotificationFeature, string> = {
  alco: "Stock Desk",
  analytics: "Analytics",
  "global-feed": "Global Feed",
  "flash-wire": "External Apps",
  "world-map": "World Map",
  sports: "Sports Desk",
  "intel-search": "Research",
  "reader-intel": "Article Reader",
  "echo-memos": "Echo Memos",
  dossier: "Report Studio",
  "news-alerts": "Alerts",
  messages: "Inbox",
  "neural-map": "Neural Map",
  predictions: "Predictions",
  files: "Unified Files",
  lens: "Lens",
  workflows: "Workflows",
  system: "God’s Eye",
};
export const notificationFeatureLabel = (feature: AppNotificationFeature) =>
  labels[feature] || "Workspace";
export const notificationTitle = (
  feature: AppNotificationFeature,
  title: string,
) => (feature === "alco" ? title.replace(/\$?ALCO\b/gi, "Stock Desk") : title);
