import React from 'react';
import { Link } from 'react-router-dom';

/** An address that is no page of the app (an old link, a typing error). */
export default function PlaceholderPage() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center font-sans">
      <h2 className="text-lg font-semibold text-(--ge-ink)">This page does not exist</h2>
      <p className="max-w-sm text-sm leading-6 text-(--ge-ink-3)">The link may be old. Every feature is in the sidebar.</p>
      <Link to="/dashboard/command-center" className="ge-btn ge-btn-small">Open Command Center</Link>
    </div>
  );
}
