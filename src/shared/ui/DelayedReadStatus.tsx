import { useEffect, useState, type ReactNode } from 'react';

/** Fast local reads finish before a loading label would be legible.
 * Only the message waits. Data, errors and actions render immediately. */
export function DelayedReadStatus({children}: {children: ReactNode}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <>{children}</> : null;
}
