import React, { Suspense, useCallback } from 'react';
import { lazy } from '../../../platform/lazyView';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { WidgetHead, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import type { AttentionList as AttentionListData } from '../../../shared/recordTypeContract';
const AttentionList = lazy(() => import('../ui/attention/AttentionList'));

/** Needs attention on the overview: the highest-priority items, each opening the editor that resolves it. Always a short
 * strip across the page (three items, or six for the detail size); with nothing to do it takes no room. */
export default React.memo(function AttentionWidget({ variant, onOpen, onEmpty }: FeatureWidgetProps) {
  const receive = useCallback((data: AttentionListData) => onEmpty?.(!data.total && !data.counting), [onEmpty]);
  return <section className="widget-attention cw-card" aria-label="Needs attention widget">
    <WidgetHead title="Needs attention" onOpen={() => onOpen({ panel: 'attention' })} openLabel="Show everything that needs attention" />
    <Suspense fallback={<WidgetWaiting label="Checking what needs attention" rows={1} height={48} />}>
      <AttentionList compact strip footer={false} onData={receive} limit={variant === 'detail' ? 6 : 3} />
    </Suspense>
  </section>;
});
