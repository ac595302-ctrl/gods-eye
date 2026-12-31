import React from 'react';
import { CheckCircle2, Loader2, Search, TriangleAlert, X } from 'lucide-react';
import { cn } from '../lib/utils';
import type { IntelSearchLaunchStatusUpdate } from '../../../intel-search/runtime/execution/intelSearchBridge';

type BridgeStatus = IntelSearchLaunchStatusUpdate['status'];

const STATUS_META: Record<BridgeStatus, {
  label: string;
  tone: string;
  Icon: React.ComponentType<{ className?: string }>;
  spin?: boolean;
}> = {
  injected: {
    label: 'Ready',
    tone: 'border-cyan-200/35 bg-cyan-300/15 text-cyan-50 ',
    Icon: CheckCircle2,
  },
  profiling: {
    label: 'Profiling',
    tone: 'border-blue-300/25 bg-blue-300/10 text-blue-100',
    Icon: Loader2,
    spin: true,
  },
  searching: {
    label: 'Searching',
    tone: 'border-amber-300/25 bg-amber-300/10 text-amber-100',
    Icon: Search,
  },
  reasoning: {
    label: 'Reasoning',
    tone: 'border-violet-300/25 bg-violet-300/10 text-violet-100',
    Icon: Loader2,
    spin: true,
  },
  completed: {
    label: 'Complete',
    tone: 'border-[rgba(130,170,210,.22)] bg-[rgba(60,110,150,.18)] text-[#cfe2f3]',
    Icon: CheckCircle2,
  },
  cancelled: {
    label: 'Cancelled',
    tone: 'border-slate-400/25 bg-slate-500/10 text-slate-200',
    Icon: X,
  },
  error: {
    label: 'Error',
    tone: 'border-rose-300/25 bg-rose-300/10 text-rose-100',
    Icon: TriangleAlert,
  },
  degraded: {
    label: 'Degraded',
    tone: 'border-amber-300/25 bg-amber-300/10 text-amber-100',
    Icon: TriangleAlert,
  },
};

export function triggerIntelBridgeHaptic(update: IntelSearchLaunchStatusUpdate) {
  if (typeof navigator === 'undefined') return;
  if (!('vibrate' in navigator) || typeof navigator.vibrate !== 'function') return;

  const pattern: Record<BridgeStatus, number | number[]> = {
    injected: 18,
    profiling: 12,
    searching: [12, 20, 12],
    reasoning: 10,
    completed: [18, 28, 18],
    cancelled: 12,
    error: [35, 30, 35],
    degraded: [22, 18, 22],
  };
  navigator.vibrate(pattern[update.status]);
}

export function IntelBridgeStatus({ update, compact = false, onDismiss }: {
  update: IntelSearchLaunchStatusUpdate | null;
  compact?: boolean;
  onDismiss?: () => void;
}) {
  if (!update) return null;

  const meta = STATUS_META[update.status];
  const Icon = meta.Icon;
  const timestamp = new Date(update.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'rounded-2xl border px-3 py-2 shadow-inner transition-all duration-300',
        meta.tone,
        compact ? 'text-[11px]' : 'text-xs'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Icon className={cn('h-3.5 w-3.5', meta.spin && 'animate-spin')} />
          {meta.label}
        </span>
        <span className="min-w-0 flex-1 break-words font-medium opacity-90">{update.detail}</span>
        <span className="tabular-nums opacity-55">{timestamp}</span>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-full border border-current/15 [background:var(--ge-inset)] opacity-70 transition hover:opacity-100"
            title="Dismiss Intel Search status"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
