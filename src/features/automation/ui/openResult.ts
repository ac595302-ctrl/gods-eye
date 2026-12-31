import { useEffect, useRef, useState } from 'react';
import { openFlowResult, type FlowOpen } from '../runtime/flowClient';

/** Opens what a run made. When it was deleted since, the button says so in its place and nothing opens (22 Dec 2026). */
const SAYS = { opened: '', gone: 'It was deleted since then. Run the workflow again to make a new one.', unread: 'It cannot be read now. Try again in a moment.' };
/** External Apps goes to the asked tab again when its window is open already. */
const asked = (place: FlowOpen): FlowOpen => place.app === 'flash-wire' && place.data ? { ...place, data: { ...place.data, sequence: Date.now() } } : place;
/** The place where a person repairs what a step needs: the sign-in of the model, the connection of an app. */
export const openRepair = (place: FlowOpen) => void openFlowResult(asked(place));
export function useOpenMade(): { open(place: FlowOpen): void; gone: string; /** It is deleted: a button for it has no use. */ lost: boolean; busy: boolean } {
  const [gone, setGone] = useState(''), [busy, setBusy] = useState(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const open = (place: FlowOpen) => {
    setBusy(true); setGone('');
    void openFlowResult(asked(place), { quiet: true })
      .then(state => { if (here.current) setGone(SAYS[state]); }, () => { if (here.current) setGone(SAYS.unread); }).finally(() => { if (here.current) setBusy(false); });
  };
  return { open, gone, lost: gone === SAYS.gone, busy };
}
