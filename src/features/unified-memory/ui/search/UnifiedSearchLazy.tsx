import './unifiedSearch.css';
import { Suspense, type ComponentProps } from 'react';
import { Search } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
export type { SearchSuggestion, SearchSuggestionGroup } from './UnifiedSearch';

/** Search hosts load the shared search lazily so it never grows a route's first-load budget. The
 * placeholder is the same field, disabled, so the header does not move while it loads. The code is asked for with the
 * host's own, so the field is in the host's first picture (22 Dec 2026). */
const UnifiedSearchModule = lazy(() => import('./UnifiedSearch').then((module) => ({ default: module.UnifiedSearch })));
if (typeof window !== 'undefined') void UnifiedSearchModule.preload();

export function UnifiedSearch(props: ComponentProps<typeof UnifiedSearchModule>) {
  return (
    <Suspense fallback={<div className={`unified-search ${props.className || ''}`} aria-hidden="true"><div className="unified-search-field"><Search size={15} /><input disabled tabIndex={-1} placeholder={props.placeholder} value={typeof props.value === 'string' ? props.value : ''} readOnly /></div></div>}>
      <UnifiedSearchModule {...props} />
    </Suspense>
  );
}
