import React from 'react';
import { Bone, LINE_WIDTHS, times, type Style } from './loadingBones';
import type { FeatureShape } from './LoadingSkeleton';

// The feature shapes of LoadingSkeleton, in their own chunk: they load when a feature first shows one. Unified Files and
// Memory Review use only the plain shapes, and the app shell loads the loader on demand, so they never carry these.

// A fixed price-like outline, so every load draws the same chart (no random numbers on screen).
const BAR_HEIGHTS = [46, 52, 49, 58, 63, 60, 67, 72, 66, 61, 69, 75, 81, 77, 70, 74, 83, 88, 84, 79, 86, 91, 87, 94];
// Records and their links for the graph shape, in percent of the box. Each link joins two records.
const NODES: Array<[x: number, y: number, size: number]> = [[50, 48, 18], [24, 30, 12], [76, 26, 13], [18, 70, 10], [40, 80, 11], [70, 74, 12], [88, 52, 9], [10, 46, 8], [60, 12, 9]];
const LINKS: Array<[from: number, to: number]> = [[0, 1], [0, 2], [0, 4], [0, 5], [1, 3], [1, 7], [2, 6], [2, 8], [5, 6], [3, 4]];

export default function LoadingShapes({ shape, count, height }: { shape: FeatureShape; count: number; height?: number }) {
  return <>{content(shape, count, height)}</>;
}

function content(shape: FeatureShape, count: number, height?: number) {
  switch (shape) {
    case 'cards': {
      // The Compact Ledger card: picture, headline, then date, publisher and actions on one line. Whole rows only: two rows
      // (one for four cards or fewer) of as many cards as the width holds. The grid hides the rest, so no lone card sits
      // on a last row.
      const rows = count <= 4 ? 1 : 2;
      return <div className="ge-sk-cards" style={{ '--rows': rows } as Style}>{times(rows * 8).map(index => (
        <div key={index} className="ge-sk-card" style={{ '--i': index } as Style}>
          <Bone className="ge-sk-picture" />
          <Bone className="ge-sk-headline" /><Bone className="ge-sk-headline is-short" />
          <div className="ge-sk-ledger"><Bone className="ge-sk-chip" /><Bone className="ge-sk-chip is-wide" /><Bone className="ge-sk-chip is-small" /></div>
        </div>
      ))}</div>;
    }
    case 'media':
      return times(count).map(index => (
        <div key={index} className="ge-sk-media" style={{ '--i': index } as Style}>
          <Bone className="ge-sk-thumb" />
          <div className="ge-sk-stack"><Bone className="ge-sk-headline" /><Bone className="ge-sk-headline is-short" /><Bone className="ge-sk-chip is-wide" /></div>
        </div>
      ));
    case 'chart':
      return <>
        <div className="ge-sk-quote"><Bone className="ge-sk-symbol" /><Bone className="ge-sk-price" /><Bone className="ge-sk-chip" /></div>
        <div className="ge-sk-bars" style={{ height: height ?? 220 }}>{BAR_HEIGHTS.map((value, index) => <span key={index} aria-hidden="true" className="ge-sk-bar" style={{ height: `${value}%`, '--i': index } as Style} />)}</div>
        <div className="ge-sk-tiles">{times(4).map(index => <Bone key={index} className="ge-sk-tile" />)}</div>
      </>;
    case 'table':
      return <div className="ge-sk-table">
        <div className="ge-sk-tr is-head">{times(5).map(cell => <Bone key={cell} />)}</div>
        {times(count).map(row => <div key={row} className="ge-sk-tr" style={{ '--i': row } as Style}>{times(5).map(cell => <Bone key={cell} />)}</div>)}
      </div>;
    case 'graph':
      return <div className="ge-sk-graph" style={{ height: height ?? 260 }}>
        {LINKS.map(([from, to], index) => {
          const [x1, y1] = NODES[from], [x2, y2] = NODES[to];
          return <span key={`l${index}`} aria-hidden="true" className="ge-sk-link" style={{ '--x1': x1, '--y1': y1, '--x2': x2, '--y2': y2, '--i': index } as Style} />;
        })}
        {NODES.map(([x, y, size], index) => <span key={`n${index}`} aria-hidden="true" className="ge-sk-node" style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, '--i': index } as Style} />)}
      </div>;
    case 'chat':
      return <>
        <Bone className="ge-sk-ask" />
        <div className="ge-sk-answer">{times(count).map(index => <Bone key={index} className="ge-sk-line" style={{ width: LINE_WIDTHS[(index + 1) % LINE_WIDTHS.length], '--i': index } as Style} />)}</div>
        <div className="ge-sk-sources">{times(3).map(index => <Bone key={index} className="ge-sk-chip is-wide" />)}</div>
      </>;
    case 'article':
      return <>
        <Bone className="ge-sk-title" /><Bone className="ge-sk-title is-short" />
        <Bone className="ge-sk-byline" />
        <Bone className="ge-sk-picture is-article" />
        {times(count).map(index => <Bone key={index} className="ge-sk-line" style={{ width: LINE_WIDTHS[(index + 1) % LINE_WIDTHS.length] }} />)}
      </>;
    case 'inbox':
      return times(count).map(index => (
        <div key={index} className="ge-sk-message" style={{ '--i': index } as Style}>
          <Bone className="ge-sk-avatar" />
          <div className="ge-sk-stack"><Bone className="ge-sk-sender" /><Bone className="ge-sk-subject" /></div>
          <Bone className="ge-sk-date" />
        </div>
      ));
  }
}
