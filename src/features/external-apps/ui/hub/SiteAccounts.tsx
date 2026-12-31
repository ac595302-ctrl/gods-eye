import { useCallback, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { PictureHeader, Row, RowList } from '../../../../shared/ui/hubParts';
import { AppMark } from './marks';

/** Optional accounts for Lens's web search (owner, 23 Dec 2026). The person signs in on the site's own page, in a window
 * that names its address (desktop/siteSignIn.cjs); this page learns only whether the site keeps a sign-in. */
export const PICTURE_SITES = 'picture-search';
type SiteId = 'google' | 'bing' | 'yandex';
interface SiteState { id: SiteId; name: string; signedIn: boolean }
interface Bridge { state(): Promise<SiteState[]>; signIn(site: SiteId): Promise<{ signedIn: boolean; refused: boolean }>; signOut(site: SiteId): Promise<{ signedIn: boolean }>; history(site: SiteId): Promise<{ opened: boolean }> }
export const siteSignIn = () => typeof window === 'undefined' ? undefined : (window as unknown as { desktopSiteSignIn?: Bridge }).desktopSiteSignIn;
const GIVES: Record<SiteId, string> = {
  google: 'Google can keep your searches in your activity, and can ask fewer robot checks.',
  bing: 'Bing keeps your searches in your Microsoft history.',
  yandex: 'Yandex uses your own settings, and can ask fewer robot checks.',
};
const plain = (error: unknown) => (error instanceof Error ? error.message : '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '') || 'That did not work. Try again.';

export default function SiteAccounts() {
  const bridge = siteSignIn();
  const [sites, setSites] = useState<SiteState[] | null>(null), [busy, setBusy] = useState<SiteId | ''>(''), [said, setSaid] = useState<Partial<Record<SiteId, string>>>({}), [problem, setProblem] = useState('');
  const read = useCallback(() => bridge?.state().then(setSites, error => setProblem(plain(error))), [bridge]);
  useEffect(() => { void read(); }, [read]);
  const run = async (site: SiteState, work: () => Promise<string>) => {
    setBusy(site.id); setSaid(all => ({ ...all, [site.id]: '' }));
    try { const text = await work(); setSaid(all => ({ ...all, [site.id]: text })); await read(); }
    catch (error) { setSaid(all => ({ ...all, [site.id]: plain(error) })); }
    finally { setBusy(''); }
  };
  return <div className="ge-hub-page hub-sites">
    <PictureHeader art="junction" at="50% 46%" title="Accounts for Lens’s web search" lead="Lens asks Google, Bing and Yandex without an account. Sign in only if you want what an account adds." />
    {!bridge ? <p className="hub-note">This works in the desktop app.</p> : problem ? <p className="hub-note" role="alert">{problem}</p>
      : <RowList label="Sites">{(sites || []).map(site => <Row key={site.id} icon={<AppMark app={site.id} />} title={site.name} text={GIVES[site.id]} note={said[site.id] || undefined} tone={said[site.id] ? 'warm' : undefined}
        end={busy === site.id ? <span role="status">{site.signedIn ? 'Signing out' : 'Finish in the other window'}</span> : site.signedIn ? <>
          <span className="ge-on"><Check aria-hidden="true" />Signed in</span>
          {site.id !== 'yandex' && <button type="button" className="ge-btn ge-btn-small" aria-label={`Open your ${site.name} search history`} onClick={() => void bridge.history(site.id).catch(error => setSaid(all => ({ ...all, [site.id]: plain(error) })))}>History</button>}
          <button type="button" className="ge-btn ge-btn-small" aria-label={`Sign out of ${site.name}`} onClick={() => void run(site, async () => (await bridge.signOut(site.id)).signedIn ? `${site.name} is still signed in. Try again.` : '')}>Sign out</button></>
          : <button type="button" className="ge-btn" aria-label={`Sign in to ${site.name}`} disabled={Boolean(busy)} onClick={() => void run(site, async () => { const answer = await bridge.signIn(site.id); return answer.signedIn ? '' : answer.refused ? 'Google does not take a sign-in inside this app. Its search still works here without one.' : 'Not signed in. The search still works.'; })}>Sign in</button>} />)}</RowList>}
    <p className="hub-small">You type your password on the site’s own page. God’s Eye sees neither the password nor your name. The sign-in is used only by Lens; the Article Reader keeps its publisher sign-ins apart. When you are signed in, the site can keep your picture searches in your account.</p>
  </div>;
}
