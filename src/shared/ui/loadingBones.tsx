import React from 'react';

// The parts every loading shape is made of (LoadingSkeleton.tsx draws the plain ones, loadingShapes.tsx the feature ones).
export const LINE_WIDTHS = ['62%', '94%', '88%', '91%', '55%'];
export type Style = React.CSSProperties & Record<`--${string}`, string | number>;
export const Bone = ({ className, style }: { className?: string; style?: Style }) => (
  <span aria-hidden="true" className={className ? `ge-bone ${className}` : 'ge-bone'} style={style} />
);
export const times = (count: number) => Array.from({ length: count }, (_, index) => index);
