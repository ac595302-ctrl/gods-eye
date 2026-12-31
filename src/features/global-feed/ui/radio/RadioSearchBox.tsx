import React from 'react';
import { Search } from 'lucide-react';

/** The station search, shown in the feed's search slot beside the topic tabs (where Watch shows its search). */
export default function RadioSearchBox({ value, onChange, onSubmit }: { value: string; onChange(value: string): void; onSubmit(text: string): void }) {
  return <form className="global-search-box radio-search-box" role="search" onSubmit={(event) => { event.preventDefault(); onSubmit(value.trim().slice(0, 60)); }}>
    <Search aria-hidden="true" />
    <input value={value} onChange={(event) => onChange(event.target.value)} placeholder="Find a station by name, city or tag" aria-label="Find a radio station" maxLength={60} />
  </form>;
}
