import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { tap } from '../../platform/touch/trackpad';

/** A button for work that takes a moment. The sign shows at the place that was pressed, but only when the work is not
 * done at once, so a quick answer does not flicker; a second press while it works does nothing. The end of a wait is
 * also felt on the trackpad, so nobody has to watch the button. */
export default function WaitButton({ onPress, icon, waiting, children, ...rest }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onPress(event: React.MouseEvent<HTMLButtonElement>): unknown; icon?: React.ReactNode; /** What the button says while it works, for example "Opening…". */ waiting?: string;
}) {
  const [shown, setShown] = useState(false), busy = useRef(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const press = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (busy.current) return;
    busy.current = true;
    let waited = false, ended: 'done' | 'stop' = 'stop';
    const timer = setTimeout(() => { waited = true; if (here.current) setShown(true); }, 150);
    try { await onPress(event); ended = 'done'; } finally { clearTimeout(timer); busy.current = false; if (here.current) setShown(false); if (waited) tap(ended); }
  };
  return <button type="button" {...rest} aria-busy={shown || undefined} onClick={(event) => void press(event)}>
    {shown ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : icon}{shown && waiting && children ? waiting : children}
  </button>;
}
