import { useEffect, useState } from 'react';
import { HUB_APP_NAME, type HubSharedLink } from '../../external-apps/shared/hub';
import { hubRequest, openExternalApps, useHubCounts, useHubEpoch } from '../../external-apps/runtime/hub';
import { SectionHead } from '../../../shared/ui/hubParts';
import { PostTime, useOpenStory } from './GlobalFeedBluesky';

const site = (url: string) => URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : url;
/** Articles that people shared in the channels the operator turned on ("Show links in Global Feed", on the channel's own
 * page in External Apps). A press opens the article; the place beside the name opens the message. Nothing shows until one
 * channel is on. */
export default function SocialShared() {
  const [shared, setShared] = useState<{ epoch: number; links: HubSharedLink[] } | null>(null);
  const [all, setAll] = useState(false), openStory = useOpenStory(), counts = useHubCounts(), epoch = useHubEpoch();
  // Replacing one account can leave the unread total unchanged. Hide its links before the next read.
  const links = shared?.epoch === epoch ? shared.links : [];
  useEffect(() => {
    const run = new AbortController();
    hubRequest<{ links: HubSharedLink[] }>('shared', undefined, run.signal).then(answer => {
      if (!run.signal.aborted) setShared({ epoch, links: answer.links || [] });
    }, () => { if (!run.signal.aborted) setShared(null); });
    return () => run.abort();
  }, [counts.total, epoch]);
  if (!links.length) return null;
  return <section className="social-shared" aria-label="Shared in your chats"><SectionHead title="Shared in your chats">{links.length > 4 && <button type="button" className="ge-btn ge-btn-small" aria-expanded={all} onClick={() => setAll((value) => !value)}>{all ? 'Show fewer' : `Show all ${links.length}`}</button>}</SectionHead>
    <ul>{links.slice(0, all ? 60 : 4).map((link) => <li key={`${link.url}:${link.place.id}`} className="ge-card">
      <button type="button" className="social-shared-story" onClick={() => openStory({ url: link.url, title: link.title || link.url})}><strong>{link.title || site(link.url)}</strong><small>{site(link.url)}</small></button>
      <p><button type="button" onClick={() => openExternalApps({ tab: link.app, chat: link.place.id })} aria-label={`Open ${link.place.name} in ${HUB_APP_NAME[link.app]}`}>{link.by} in {link.place.name}</button><PostTime iso={link.at} /></p></li>)}</ul></section>;
}
