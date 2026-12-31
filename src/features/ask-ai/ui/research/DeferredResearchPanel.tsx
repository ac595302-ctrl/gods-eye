import type React from 'react';
import { deferredResearchFeature } from './DeferredResearchFeature';

// No runtime panel import here. Discovery remains owned by the surface/client.
export default deferredResearchFeature<React.ComponentProps<typeof import('./ResearchPanel').default>>(
  () => import('./ResearchPanel'), 'Research', props => props.active, () => <ResearchPanelSkeleton/>,
);

/** The panel's own frame while its code loads (about a second on first open): header, empty body and composer, quiet and
 * without actions, so the dock does not flash a bare notice and a Close bar. Styles live with the hosts' panel CSS. */
export function ResearchPanelSkeleton() {
  return <div className="research-panel-skeleton" role="status" aria-label="Opening research">
    <span className="research-panel-skeleton-head" aria-hidden="true"/><span className="research-panel-skeleton-body" aria-hidden="true"/><span className="research-panel-skeleton-composer" aria-hidden="true"/>
  </div>;
}
