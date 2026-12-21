import { useEffect, useRef } from 'react';

/** Scrolls the panel into view when it opens (it may open far from the button in a long list). */
export function useScrollIntoView() {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, []);
  return ref;
}
