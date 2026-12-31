import React from 'react';
import { useAppStore } from '../../store/useAppStore';
import WindowBase from '../ui/WindowBase';
import { currentFeatureLabel } from '../../platform/featureCompatibility';

type WindowAppErrorBoundaryProps = {
  appId: string;
  appLabel?: string;
  windowId?: string;
  children: React.ReactNode;
  onRetry?: () => void;
  renderWindowShellOnError?: boolean;
};

type WindowAppErrorBoundaryState = {
  message: string;
  retryKey: number;
};

export default class WindowAppErrorBoundary extends React.Component<
  WindowAppErrorBoundaryProps,
  WindowAppErrorBoundaryState
> {
  state: WindowAppErrorBoundaryState = { message: '', retryKey: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.stack || error.message : String(error) };
  }

  componentDidCatch(error: unknown) {
    console.error(`Window app error [${this.props.appId}]:`, error);
  }

  handleRetry = () => {
    this.setState((state) => ({ message: '', retryKey: state.retryKey + 1 }));
    this.props.onRetry?.();
  };

  handleClose = () => {
    const { windows, activeWindowId, closeWindow } = useAppStore.getState();
    const { appId, windowId } = this.props;

    const target = windowId
      ? windows.find((w) => w.id === windowId)
      : windows.find((w) => w.type === appId && w.id === activeWindowId)
        ?? windows.filter((w) => w.type === appId).at(-1);

    if (target) {
      closeWindow(target.id);
      return;
    }

    window.dispatchEvent(new CustomEvent('gods-eye:close-app-window', { detail: { appId, windowId } }));
  };

  render() {
    if (!this.state.message) {
      return <React.Fragment key={this.state.retryKey}>{this.props.children}</React.Fragment>;
    }

    const label = this.props.appLabel ?? currentFeatureLabel(this.props.appId, 'This window');

    const fallback = (
      <div className="flex h-full w-full items-center justify-center p-4" data-module-error="" role="alert">
        <div className="ge-card w-full max-w-lg p-6">
          <h2 className="text-base font-semibold text-(--ge-ink)">{label} stopped working</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-(--ge-ink-2)">
            The rest of God&apos;s Eye still runs. Try again, or close this window.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={this.handleRetry} className="ge-btn ge-btn-small ge-btn-primary">Retry</button>
            <button type="button" onClick={this.handleClose} className="ge-btn ge-btn-small">Close Window</button>
          </div>
          <details className="mt-4 text-[11.5px]">
            <summary className="cursor-pointer py-1 text-(--ge-ink-3)">Error details</summary>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 leading-relaxed text-(--ge-ink-2)">{this.state.message}</pre>
          </details>
        </div>
      </div>
    );

    if (this.props.renderWindowShellOnError && this.props.windowId) {
      return <WindowBase windowId={this.props.windowId}>{fallback}</WindowBase>;
    }

    return fallback;
  }
}
