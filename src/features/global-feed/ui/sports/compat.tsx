import React from 'react';
import GlobalFeed from '..';

/**
 * Compatibility host for persisted windows, shortcuts, and model launches that
 * still target the historical `sports` feature id. The underlying Sports
 * Command implementation is rendered inside Global Feed's Sports surface.
 */
export default function SportsGlobalFeedCompatibility() {
  return <GlobalFeed initialSurface="sports" />;
}
