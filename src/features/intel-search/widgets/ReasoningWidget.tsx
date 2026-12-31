import React from 'react';
import ResearchWidget from './ResearchWidget';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { WidgetHead } from '../../../platform/widgets/WidgetParts';
/** Research on the overview: the last questions and one line to ask the next. */
export default React.memo(function ReasoningWidget(props: FeatureWidgetProps) {
  return <section className="cw-card cw-research" aria-label="Research widget"><WidgetHead title="Research" onOpen={() => props.onOpen()} openLabel="Open Intel Search" /><ResearchWidget {...props} /></section>;
});
