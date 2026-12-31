import { noJson } from './noJson';
import type { ResolvedUniversalHandoff, UniversalHandoffRequest } from './universalHandoff';

/**
 * Asks the server to verify canonical records for a handoff (their current revision, sources and grants) and returns
 * them resolved, ready for `buildUniversalHandoffLaunch`. The one client of `/api/world-memory/handoff`: the Use in menu
 * of a record and a Sheet table's Use in > Ask both go through it. It reads and opens nothing else; no model runs.
 */
export async function requestUniversalHandoff(request: UniversalHandoffRequest): Promise<ResolvedUniversalHandoff> {
  const response = await fetch('/api/world-memory/handoff', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = await response.json().catch(noJson);
  if (!response.ok) throw Error((body as { error?: string }).error || `Handoff refused (${response.status}).`);
  return body as ResolvedUniversalHandoff;
}
