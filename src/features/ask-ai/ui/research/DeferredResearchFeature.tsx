import React, { Suspense, useState } from 'react';
import { lazy } from '../../../../platform/lazyView';

class FeatureLoadBoundary extends React.Component<{
  children: React.ReactNode; label: string; visible: boolean; onRetry(): void; onClose?: () => void;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.visible) return null;
    return <aside className="research-conversations" role="alert">
      <p>{this.props.label} could not be loaded. Your chat and draft are unchanged.</p>
      <button type="button" onClick={this.props.onRetry}>Retry loading {this.props.label}</button>
      {this.props.onClose && <button type="button" onClick={this.props.onClose}>Close</button>}
    </aside>;
  }
}

/** Each optional owner recovers locally without remounting the chat controller. */
export function deferredResearchFeature<P extends object>(
  load: () => Promise<{ default: React.ComponentType<P> }>, label: string,
  isVisible: (props: P) => boolean = () => true,
  /** Content to show while the renderer loads, instead of a bare loading notice. */
  placeholder?: (props: P) => React.ReactNode,
) {
  const owned = () => placeholder ? lazy(load, 0) : lazy(load);
  const shared = owned();
  return function DeferredFeature({ onLoadClose, ...props }: P & { onLoadClose?: () => void }) {
    const [owner, setOwner] = useState(() => ({ Component: shared, revision: 0 }));
    const onClose = onLoadClose || (props as { onClose?: () => void }).onClose;
    const visible = isVisible(props as P);
    return <FeatureLoadBoundary key={owner.revision} label={label} onClose={onClose} visible={visible}
      onRetry={() => setOwner(current => ({ Component: owned(), revision: current.revision + 1 }))}>
      <Suspense fallback={!visible ? null : placeholder ? placeholder(props as P) : <aside className="research-conversations" role="status">
        <p>Loading {label}…</p>{onClose && <button type="button" onClick={onClose}>Close</button>}
      </aside>}>
        <owner.Component {...props as P} />
      </Suspense>
    </FeatureLoadBoundary>;
  };
}
