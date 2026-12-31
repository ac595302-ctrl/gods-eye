import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import './worldView.css';
import { mapObstructions, observeMapObstructions } from './mapObstructions';

/** One owned observer set keeps provider/camera panels in the free map lane. */
export default function WorldViewDock({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState({ left: 16, right: 16, cameraBottom: 0 });
  useLayoutEffect(() => {
    const dock = ref.current, parent = dock?.parentElement;
    if (!dock || !parent) return;
    const measure = () => {
      const bounds = parent.getBoundingClientRect(), blocked = mapObstructions(parent, bounds);
      let left = Math.max(16, blocked.left + 16), right = Math.max(16, blocked.right + 16);
      // At phone widths the existing side panes are drawers, not permanent columns.
      if (bounds.width - left - right < 100) {
        // The folded strip stays reachable on the side opposite a wide feed.
        // Keep the actual right obstruction when there is usable space to its left.
        if (bounds.width - right >= 100) left = 16;
        else left = right = 16;
      }
      const camera = dock.querySelector<HTMLElement>('.world-camera-tray');
      const cameraBottom = camera ? Math.max(0, camera.getBoundingClientRect().bottom - bounds.top) : 0;
      setLayout(previous => previous.left === left && previous.right === right && previous.cameraBottom === cameraBottom
        ? previous : { left, right, cameraBottom });
    };
    return observeMapObstructions(parent, parent, measure, true);
  }, []);
  return <div ref={ref} className="world-view-dock" style={{ left: layout.left, right: layout.right, '--world-camera-bottom': `${layout.cameraBottom}px` } as CSSProperties}>{children}</div>;
}
