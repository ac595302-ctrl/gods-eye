import React, { Suspense, type ComponentType } from 'react';
import { lazy } from '../../platform/lazyView';
import { Bone, LINE_WIDTHS, times } from './loadingBones';

/** rows: list entries. lines: text of one article or panel. block: one chart or card.
 * The feature shapes show where that feature's content will appear (owner, 6 Dec 2026: "i love the loading animation in
 * unified files so apply that similar animation in more needed place and more unique loading animations per feature"):
 * cards: news cards (Global Feed). media: results with a picture (YouTube, X, Bluesky). chart: a price chart (Stock Desk).
 * table: a screen or data table. graph: a map of linked records (Neural Map). chat: a question and its answer (Intel Search,
 * Ask AI). article: one article or message (Reader, Gmail). inbox: messages (Gmail). */
export type LoadingSkeletonShape = 'rows' | 'lines' | 'block' | 'cards' | 'media' | 'chart' | 'table' | 'graph' | 'chat' | 'article' | 'inbox';

export interface LoadingSkeletonProps {
  /** Says what is loading, for screen readers ("Loading the review queue"). */
  label: string;
  shape?: LoadingSkeletonShape;
  count?: number;
  /** Row or block height in pixels (rows, block, graph and chart). */
  height?: number;
  className?: string;
  /** The surrounding view already says what is loading; the shapes are then hidden from screen readers. */
  decorative?: boolean;
}

const DEFAULT_COUNT: Record<LoadingSkeletonShape, number> = { rows: 5, lines: 5, block: 1, cards: 6, media: 4, chart: 1, table: 6, graph: 1, chat: 4, article: 6, inbox: 7 };
export type FeatureShape = Exclude<LoadingSkeletonShape, 'rows' | 'lines' | 'block'>;

// The feature shapes load with their own small chunk (loadingShapes.tsx), when a feature first shows one: the shapes fade
// in 120 ms after they mount (loadingSkeleton.css) and the code arrives from the disk in less. A failed load draws nothing.
const nothing = { default: (() => null) as ComponentType<any> };
const LoadingShapes = lazy<{ shape: FeatureShape; count: number; height?: number }>(() => import('./loadingShapes').catch(() => nothing));
export const preloadLoadingShapes = LoadingShapes.preload;

function plainContent(shape: LoadingSkeletonShape, count: number, height?: number) {
  if (shape === 'lines') return times(count).map(index => <Bone key={index} style={{ height, width: LINE_WIDTHS[index % LINE_WIDTHS.length] }} />);
  if (shape === 'rows' || shape === 'block') return times(count).map(index => <Bone key={index} style={{ height }} />);
  return <Suspense fallback={null}><LoadingShapes shape={shape} count={count} height={height} /></Suspense>;
}

/** The app's loading placeholder (first used by Memory Review and Unified Files): quiet shimmering shapes where content
 * will appear. It appears only after a short wait, so a quick read does not flash, and stays still under reduced motion.
 * Every moving part uses transform or opacity only, so the compositor draws it while the page is busy loading. */
export default function LoadingSkeleton({ label, shape = 'rows', count, height, className, decorative }: LoadingSkeletonProps) {
  return (
    <div className={`ge-skeleton ge-skeleton-${shape}${className ? ` ${className}` : ''}`} {...(decorative ? { 'aria-hidden': true } : { role: 'status', 'aria-label': label })}>
      {plainContent(shape, count ?? DEFAULT_COUNT[shape], height)}
    </div>
  );
}
