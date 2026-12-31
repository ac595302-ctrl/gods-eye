import React from 'react';
import { ExternalLink } from 'lucide-react';
import { PUBLISHER_ACCESS, publisherAccess } from '../shared/publisherAccess';
import './publisherAccess.css';

/** No account data or subscription state passes through the app. */
export function PublisherAccessSettings() {
  return <section className="publisher-access" aria-label="Publisher access">
    <h2>Publisher access</h2>
    <p>Sign in or manage a subscription on the publisher’s website. These links open your browser; Reader may still show a preview.</p>
    <div className="publisher-access-links">
      {PUBLISHER_ACCESS.map(publisher => <a key={publisher.name} className="ge-btn ge-btn-small" href={publisher.home} target="_blank" rel="noopener noreferrer">
        Open {publisher.name}<ExternalLink size={14} aria-hidden="true" />
      </a>)}
    </div>
  </section>;
}

export function PublisherAccessLink({source, addresses}: {source: unknown; addresses: readonly unknown[]}) {
  const access = publisherAccess(source, addresses);
  if (!access) return null;
  return <a className="ge-btn ge-btn-small publisher-access-article" href={access.url} target="_blank" rel="noopener noreferrer">
    Open {access.publisher.name} in browser<ExternalLink size={14} aria-hidden="true" />
  </a>;
}
