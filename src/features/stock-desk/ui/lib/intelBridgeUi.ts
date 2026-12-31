import type { IntelBackgroundJobStatusUpdate } from '../../../intel-search/runtime/execution/intelSearchBridge';

type OpenWindow = (
  type: string,
  title: string,
  data?: Record<string, unknown>,
  defaultSize?: { width: number; height: number },
) => string | undefined;

export function openAlcoIntelSearchWindow(
  openWindow: OpenWindow,
  args: {
    sessionId?: string | null;
    source: string;
    symbol?: string;
    title?: string;
    packetFileName?: string;
    packetKind?: string;
  },
) {
  const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
  const width = Math.min(1180, Math.max(420, viewportWidth - 72));
  const height = Math.min(820, Math.max(420, viewportHeight - 72));
  const symbol = args.symbol?.trim().toUpperCase();

  return openWindow(
    'intel-search',
    args.title || (symbol ? `${symbol} $ALCO INTEL SEARCH` : '$ALCO INTEL SEARCH'),
    {
      compactLaunch: true,
      hideFunctionControls: false,
      initialScope: 'alco',
      requestedMode: 'standard',
      source: args.source,
      sessionId: args.sessionId || null,
      symbol,
      packetFileName: args.packetFileName,
      packetKind: args.packetKind,
    },
    { width, height },
  );
}
