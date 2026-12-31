import React from 'react';
import { lazy } from '../../../platform/lazyView';
import { DEFAULT_OVERVIEW_WIDGETS } from '../widgets/widgetLayout';
import '../widgets/widgets.css';
const BOARD = 'gods-eye:command-center:original-overview-widgets:v2';
// The board asks for the code of the widgets it will draw, so the overview comes as one picture and not widget by widget.
const WidgetBoard = lazy(() => import('../widgets/WidgetBoard').then(module => { module.preloadBoard(BOARD, DEFAULT_OVERVIEW_WIDGETS); return module; }));
if (typeof window !== 'undefined') void WidgetBoard.preload();

/** The overview IS the widget host. Editing changes its controls, never its identity. */
export default function CommandCenter() {
  return <div className="command-center-feature">
    <React.Suspense fallback={<p role="status">Opening overview…</p>}><WidgetBoard mainView storageKey={BOARD} defaults={DEFAULT_OVERVIEW_WIDGETS}/></React.Suspense>
  </div>;
}
