import { wholeSentences } from '../../../shared/wordLines';
import React, { Suspense } from 'react';
import { BookOpen } from 'lucide-react';
import { useAppStore } from '../../../store/useAppStore';
import WindowBase from '../../../components/ui/WindowBase';
import { ShellLoadingSkeleton } from '../../../shared/ui/shellDecor';

/** Records opened from Unified Memory carry the stored publisher slug: help-net-security, wtov, motogp-com. */
const sourceName = (value: unknown) => {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)) return v || 'Article';
  if (/^[wk][a-z]{2,3}$/.test(v)) return v.toUpperCase();
  const domain = v.match(/^(.+)-(com|org|net)$/);
  return domain ? domain[1] + '.' + domain[2] : v.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
};

/** Immediate, closeable shell while the real reader module downloads/evaluates. */
export default function ReaderOpeningShell({ windowId }: { windowId: string }) {
  const data = useAppStore(state => state.windows.find(window => window.id === windowId)?.data);
  return <WindowBase windowId={windowId} title="Article Reader" contentClassName="!overflow-hidden">
    <div className="reader-opening-shell flex min-h-0 flex-1 flex-col [background:var(--ge-inset)] p-6 sm:p-8" role="status" aria-live="polite">
      <div className="mb-5 flex items-center gap-3 text-sm text-(--ge-ink-2)"><BookOpen className="h-5 w-5 text-(--ge-accent)" />{sourceName(data?.source)}</div>
      <h1 className="text-2xl font-semibold leading-snug text-(--ge-ink) [letter-spacing:var(--ge-display-tracking)]">{data?.title || 'Opening article'}</h1>
      {wholeSentences(data?.contentSnippet || data?.summary) && <p className="mt-5 max-w-2xl text-sm leading-relaxed text-(--ge-ink-3)">{wholeSentences(data?.contentSnippet || data?.summary)}</p>}
      <p className="mt-7 text-xs text-(--ge-ink-3)">Feed preview · full publisher text is loading</p>
      <Suspense fallback={null}><ShellLoadingSkeleton label="Opening Article Reader" shape="lines" count={7} className="mt-3 max-w-2xl !px-0" decorative /></Suspense>
    </div>
  </WindowBase>;
}
