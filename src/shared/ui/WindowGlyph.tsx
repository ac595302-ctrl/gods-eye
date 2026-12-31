import React from 'react';

/**
 * The window mark (owner, 6 Dec 2026: "a neat design for that button", with the glass folders and the liquid glass
 * examples). A frame with a sidebar is the app; a small window with a title bar is the feature. At rest the window is the
 * frame's top right corner. When its control is pointed at or focused, the window lifts out of the frame: the
 * feature leaves as a window. A feature that is out shows its window out and lit; pointing at Close window or Back to
 * app slides it back in. Two overlapping squares would read as Copy; the sidebar line and the title bar make it the app
 * and a window. The same mark is on every window action: the sidebar row, the collapsed rail's label, a window's title
 * bar and an OS window's Back to app.
 *
 * Its control carries the class ge-window-glyph-host. Styles are in windowGlyph.css (loaded by App.tsx): transform on one
 * 14 px group, on pointing only. This file imports no CSS, so unit tests can load it.
 */
export function WindowGlyph({ out = false, size = 14 }: { out?: boolean; size?: number }) {
  return (
    <svg className="ge-window-glyph" data-out={out || undefined} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {/* The app: a frame with its sidebar along the left. */}
      <g className="ge-window-glyph-pane">
        <rect x="1.25" y="3.25" width="11.5" height="11.5" rx="2.2" />
        <path d="M4 3.7v10.6" />
      </g>
      {/* The feature: a window with a title bar, drawn where it stands when out. At rest it fills the frame's top right
          corner, its edges on the frame's edges, so the two read as one app. */}
      <g className="ge-window-glyph-sheet">
        <rect x="8.5" y="0.75" width="6.75" height="6" rx="2.2" />
        <path className="ge-window-glyph-bar" d="M8.5 3.05v-.1a2.2 2.2 0 0 1 2.2-2.2h2.35a2.2 2.2 0 0 1 2.2 2.2v.1z" />
      </g>
    </svg>
  );
}
