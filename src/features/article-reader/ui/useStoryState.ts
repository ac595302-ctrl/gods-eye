import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';

/** State that belongs to one story of the reader. When the window shows another story (next, previous), the value is that
 * story's own first value in the same drawing: the last story's text never stands under the new title for a frame
 * (owner, 20 Dec 2026: "it can flicker some article text"). */
export function useStoryState<T>(story: string, first: T): [T, Dispatch<SetStateAction<T>>] {
  const [held, setHeld] = useState<{ story: string; value: T }>(() => ({ story, value: first }));
  const live = useRef({ story, first });
  live.current = { story, first };
  const set = useCallback((next: SetStateAction<T>) => setHeld(previous => {
    const { story, first } = live.current, before = previous.story === story ? previous.value : first;
    const value = typeof next === 'function' ? (next as (value: T) => T)(before) : next;
    return previous.story === story && Object.is(previous.value, value) ? previous : { story, value };
  }), []);
  return [held.story === story ? held.value : first, set];
}
