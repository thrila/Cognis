import { useEffect, useRef } from 'react';
import { useHere } from '@/hooks/location';

/** Route changes start at the top; hash links land on their section after render. */
export function ScrollManager() {
  const location = useHere();
  const opened = useRef(true);

  useEffect(() => {
    // The first page is where the browser put it. Someone may have been reading it before this script ran.
    const first = opened.current;
    opened.current = false;
    if (first && (location.hash === '' || window.scrollY > 0)) return;
    if (location.hash !== '') {
      const id = location.hash.slice(1);
      const target = document.getElementById(id);
      if (target !== null) {
        target.scrollIntoView({ block: 'start' });
        return;
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.path, location.hash]);

  return null;
}

export function usePageTitle(title: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = title === '' ? previous : `${title} — Cognis`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
