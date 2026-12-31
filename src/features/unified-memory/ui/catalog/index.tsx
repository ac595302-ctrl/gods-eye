import React from 'react';
import UnifiedMemoryShell from '../UnifiedMemoryShell';

/** Compatibility surface: legacy Entity Database launches now open Unified Memory's Entity Catalog. */
export default function DatabaseCompatibilityRoute({ launchData,windowId }: { launchData?: unknown;windowId?:string } = {}) {
  const query = launchData && typeof launchData === 'object'
    ? String((launchData as { query?: unknown }).query || '').trim()
    : '';
  return <UnifiedMemoryShell initialMemoryView="catalog" initialQuery={query || undefined} launchData={launchData} windowId={windowId} />;
}
