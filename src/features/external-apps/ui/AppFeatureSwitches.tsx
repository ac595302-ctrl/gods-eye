import { noJson } from '../../../shared/noJson';
import { useEffect, useState } from 'react';
import { Boxes } from 'lucide-react';

/** Operator switches for God's Eye's own features over the agent API (news program pass 4). A capability works for an
 * agent only when it is on here and granted to that agent's scope below; writes still wait for approval. */
const FEATURES = [
  { id: 'godseye.memory.read', title: 'Unified Memory reads', detail: 'Search and read records a cloud model may read: articles, reports, map pictures, notes and market packets. Private and restricted records stay out.' },
  { id: 'godseye.alerts.read', title: 'Ranked alerts', detail: 'Read your alerts: tier, score, the reasons, the articles with their Memory IDs, and what was decided, by whom and when. Your notes stay in the app.' },
  { id: 'godseye.alerts.write', title: 'Propose alert rules', detail: 'An agent can propose an alert rule; it exists only after you approve it.' },
  { id: 'godseye.alerts.decide', title: 'Propose decisions on alerts', detail: 'An agent can propose to mark alerts handled, dismissed, snoozed, reopened, important or not important. Nothing changes until you approve; each decision is kept in the alert\'s history as the agent\'s.' },
  { id: 'godseye.reports.write', title: 'Draft Report Studio reports', detail: 'An agent can propose a report draft; it is saved to Report Studio and Unified Memory only after you approve it. You publish, never the agent.' },
  { id: 'godseye.maps.write', title: 'Request World Map pictures', detail: 'An agent can ask for a picture of a place. After you approve, World Map shows the request and you take or decline the picture.' },
  { id: 'godseye.market.read', title: 'Price candles', detail: 'Read daily, weekly and real-time intraday candles from Stock Desk. Delayed bars are never shown as intraday.' },
  { id: 'godseye.citations.read', title: 'Citation checks', detail: 'Check whether cited links answer and whether quoted words are in a source an agent may read. Agents get the verdicts only, never the source text.' },
] as const;

type Switches = Record<string, boolean>;
async function call(init?: RequestInit): Promise<Switches> {
  const response = await fetch('/api/connectors/settings/godseye', { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json' } });
  const body = await response.json().catch(noJson) as { capabilities?: Switches; error?: string };
  if (!response.ok || !body.capabilities) throw Error(typeof body.error === 'string' ? body.error : `The switches could not be read (HTTP ${response.status}).`);
  return body.capabilities;
}

export default function AppFeatureSwitches() {
  const [switches, setSwitches] = useState<Switches | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => { let live = true; call().then(value => { if (live) setSwitches(value); }, error => { if (live) setProblem(error.message); }); return () => { live = false; }; }, []);
  const toggle = async (id: string, enabled: boolean) => {
    setBusy(id); setProblem('');
    try { setSwitches(await call({ method: 'PATCH', body: JSON.stringify({ capabilityId: id, enabled }) })); }
    catch (error) { setProblem(error instanceof Error ? error.message : 'The switch could not be changed.'); }
    finally { setBusy(''); }
  };
  return <section className="ge-card p-4 sm:p-5" aria-labelledby="agent-app-features-heading">
    <h3 id="agent-app-features-heading" className="flex items-center gap-2 font-semibold text-(--ge-ink)"><Boxes className="h-4 w-4 text-(--ge-accent)" aria-hidden="true" /> God's Eye features for agents</h3>
    <p className="mt-1 text-xs text-(--ge-ink-3)">Off by default. An agent needs the switch on here and a grant for its scope. Every call is rate limited and recorded in the audit log.</p>
    <div className="mt-3 flex flex-col gap-2">
      {FEATURES.map(feature => <label key={feature.id} className="flex items-start gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-xs text-(--ge-ink-2)">
        <input type="checkbox" className="mt-0.5" checked={Boolean(switches?.[feature.id])} disabled={!switches || Boolean(busy)} onChange={event => void toggle(feature.id, event.target.checked)} />
        <span className="min-w-0"><span className="block font-semibold text-(--ge-ink)">{feature.title}</span><span className="mt-0.5 block leading-relaxed text-(--ge-ink-3)">{feature.detail}</span></span>
      </label>)}
    </div>
    {problem && <p role="alert" className="mt-2 text-xs text-amber-200">{problem}</p>}
  </section>;
}
