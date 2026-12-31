import { Suspense, useId } from 'react';
import { ArrowLeft, CopyCheck, History, UserRoundSearch } from 'lucide-react';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { lazy } from '../../../../platform/lazyView';

const IdentityReviewQueue = lazy(() => import('./IdentityReviewQueue'));
const NewsIdentityReview = lazy(() => import('./NewsActorRepairPanel'));
const IdentityHistory = lazy(() => import('./MergeCorrectionHistory'));

const panels = [
  { id: 'duplicates', label: 'Possible duplicates', icon: CopyCheck },
  { id: 'review', label: 'Names to check', icon: UserRoundSearch },
  { id: 'history', label: 'Past corrections', icon: History },
] as const;
export type IdentityPanel = typeof panels[number]['id'] | null;

/** The controls stay visible above one scroll region. The host owns which panel
 * is open, so switching collections or opening a record also retires its reads. */
export default function PeopleIdentityTools({ open, initialQuery, onChanged, onOpenRecord, onReviewingChange }: {
  open: IdentityPanel; initialQuery: string; onChanged: () => Promise<void>; onOpenRecord: (objectId: string) => void; onReviewingChange: (panel: IdentityPanel) => void;
}) {
  const id = useId();
  const close = () => onReviewingChange(null);
  return (
    <div className="unified-library-quality">
      <div className="library-review-tools" role="group" aria-label="Identity review">
        {panels.map(({ id: key, label, icon: Icon }) => <button type="button" key={key}
          aria-expanded={open === key} aria-controls={open === key ? id : undefined}
          onClick={() => onReviewingChange(open === key ? null : key)}><Icon size={15} aria-hidden="true"/>{label}</button>)}
        {open && <button type="button" onClick={close}><ArrowLeft size={15} aria-hidden="true"/>Back to people</button>}
      </div>
      {open && <div className="library-review-panel" id={id} key={open} tabIndex={0} role="region" aria-label="Identity review details">
        <Suspense fallback={<LoadingSkeleton label="Reading identity decisions" count={3} height={56} />}>
          {open === 'duplicates' && <IdentityReviewQueue onOpenRecord={(objectId) => { close(); onOpenRecord(objectId); }} onChanged={onChanged} />}
          {open === 'review' && <NewsIdentityReview initialQuery={initialQuery} onChanged={onChanged} />}
          {open === 'history' && <IdentityHistory revision={null} onChanged={onChanged} />}
        </Suspense>
      </div>}
    </div>
  );
}
