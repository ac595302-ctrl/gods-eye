import React from 'react';
import GlobalFeed from '..';

/**
 * Compatibility route for saved layouts, deep links, and older launch contracts.
 * Timeline presentation and data ownership now live inside Global Feed.
 */
export default function TimelineCompatibilityRoute() {
  return <GlobalFeed initialView="timeline" />;
}
