import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { Radar } from 'lucide-react';
import { WidgetHead, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { useWidgetInView } from '../../../platform/widgets/inView';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty } from '../../../platform/widgets/widgetRead';
import { requestSituationCheck, useActiveSituation } from '../ui/situationStore';
import { worldSceneChangedAt } from '../ui/worldScenes';
import { retrySituationChecks, useSituationChecks } from '../ui/situationChecks';
import { SituationCard } from './SituationCard';
import { WORLD_LAND_PATHS } from './worldLand';

const landPath = WORLD_LAND_PATHS.join('');

/** The saved-view owner coalesces checks with the map, verifies source access and cancels on
 * unsubscribe. The widget never keeps a second copy of a situation in the dashboard's cache. */
function WatchedSituation({ variant, onEmpty, onOpen, refreshKey, height }: FeatureWidgetProps & { height: React.MutableRefObject<number> }) {
  const { scene, confirmed, issue, pending, checking } = useActiveSituation();
  const checks = useSituationChecks(scene, !!(confirmed && !pending && !issue));
  const previous = useRef(refreshKey);
  useEffect(() => {
    if (previous.current !== refreshKey) requestSituationCheck();
    previous.current = refreshKey;
  }, [refreshKey]);
  // This widget is explicitly added. Its empty state starts the first watch.
  useReportEmpty(false, onEmpty);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const measured = card.current?.offsetHeight;
    if (measured && confirmed) height.current = measured;
  }, [confirmed, height, scene, variant]);
  const ready = confirmed && !pending && !issue && scene?.watch;
  const open = () => onOpen({ situationFeed: true, situationRequest: Date.now() });
  return <section ref={card} aria-label="Watched situation" className="cw-card cw-situation">
    <WidgetHead title="Situation" onOpen={open} openLabel={ready ? 'Open the watched situation in World Map' : 'Open Situations in World Map'}>
      {checking && ready && <span role="status" className="cw-when">Checking…</span>}
    </WidgetHead>
    {!scene ? <div className="cw-situation-start">
        <p className="cw-quiet">Follow local reporting and your latest checks.</p>
        <button type="button" className="ge-btn ge-btn-small" onClick={open}>
          <Radar size={15} aria-hidden="true"/>Choose a situation
        </button>
      </div>
      : ready ? <><SituationCard name={scene.name} watch={{ ...ready, verified: checks.entries.flatMap(entry => entry.state === 'unavailable' ? [] : [entry.mark]) }}
        checksPending={checks.state === 'checking'} checksFailed={checks.state === 'failed'} unavailableChecks={checks.entries.filter(entry => entry.state === 'unavailable').length}
        changedAt={worldSceneChangedAt(scene)} landPath={landPath} expanded={variant === 'detail'} />
        {checks.state === 'failed' && <button type="button" className="cw-inline" onClick={retrySituationChecks}>Retry saved sources</button>}</>
      : issue || pending ? <p className="cw-quiet" role={issue ? 'alert' : 'status'}>
        {issue || 'Waiting for Unified Memory. Open Situations in World Map to check this watch.'}{' '}
        <button type="button" className="cw-inline" disabled={checking} onClick={requestSituationCheck}>
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </p> : <WidgetWaiting label="Checking the saved situation…" rows={1} height={height.current} />}
  </section>;
}

/** An offscreen widget holds only its height. Returning to the page subscribes to the current selection. */
export default React.memo(function SituationWidget(props: FeatureWidgetProps) {
  const inView = useWidgetInView(), height = useRef(220);
  return inView ? <WatchedSituation {...props} height={height} /> : <div aria-hidden="true" style={{ height: height.current }} />;
});
