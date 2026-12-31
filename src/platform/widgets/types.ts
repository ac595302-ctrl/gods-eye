/** Compact feature-owned views can be hosted in any dashboard, not just Command Center. */
export interface FeatureWidgetProps {
  variant: 'summary' | 'detail'; onOpen(data?: unknown): void; refreshKey?: number; headerActions?: import('react').ReactNode; onRefreshStateChange?(busy: boolean): void;
  /** Tells the host that there is nothing to show now: a widget with nothing takes no room on the page. */
  onEmpty?(empty: boolean): void;
  /** The other widgets on the page, so that no fact stands there twice. */
  beside?: readonly string[];
}
