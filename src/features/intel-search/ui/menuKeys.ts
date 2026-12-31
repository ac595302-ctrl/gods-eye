import type { KeyboardEvent } from 'react';

/** The arrow, Home and End keys of a menu. Escape belongs to closeOnOutside. */
export function menuKeys(event: KeyboardEvent<HTMLElement>) {
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  const current = items.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
  const next = event.key === 'ArrowDown' ? (current + 1) % items.length : event.key === 'ArrowUp' ? (current + items.length - 1) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
  if (next === null) return;
  event.preventDefault(); event.stopPropagation(); items[next]?.focus();
}
