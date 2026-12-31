import React from 'react';
import { UnifiedSearch } from '../../unified-memory/ui/search/UnifiedSearchLazy';

/** The search on tabs that have no article filter of their own (Watch, Social, For You, Memory Review): the shared
 * Unified Memory search, whose Enter shows results from every Global Feed tab. */
export function GlobalFeedSearchBox({ value, onChange, onSubmit, onPreview }: { value: string; onPreview(query: string): void; onChange(value: string): void; onSubmit(query: string): void }) {
  return <form className="global-search-box" onSubmit={(event) => { event.preventDefault(); if (value.trim().length >= 2) onSubmit(value.trim()); }}>
    <UnifiedSearch host="global-feed" className="global-unified-search" ariaLabel="Search Global Feed and Memory" placeholder="Search every feed tab"
      value={value} onChange={onChange} onSubmit={(query) => { if (query.trim().length >= 2) onSubmit(query.trim()); }} onRecent={onPreview}
      onOpenRecord={(hit) => { onChange(hit.object.displayLabel); onPreview(hit.object.displayLabel); }} submitLabel={(query) => `Search every Global Feed tab and the web for “${query}”`} />
  </form>;
}
