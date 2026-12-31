import React from 'react';

/** One part of the feed that reads something of its own (a section, a dialog, videos, markets). When it cannot be drawn,
 * because an answer has a form it does not know, the rest stays: the part says so with a way to try again, or, when it
 * only adds to the page (`quiet`), it leaves its place. Another `about` (topic, search) is drawn anew. */
export default class FeedPart extends React.Component<{ name: string; about?: string; quiet?: boolean; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(`Global Feed, ${this.props.name}:`, error); }
  componentDidUpdate(before: { about?: string }) { if (this.state.failed && before.about !== this.props.about) this.setState({ failed: false }); }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    return <div className="feed-part-failed flex flex-col items-start gap-3 p-5 text-[13.5px] text-(--ge-ink-2)" role="alert" data-module-error=""><p>{this.props.name} could not be shown now. Your stories and settings are unchanged.</p>
      <button type="button" className="ge-btn ge-btn-small" onClick={() => this.setState({ failed: false })}>Try again</button></div>;
  }
}
