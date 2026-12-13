import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** Route changes start at the top; hash links land on their section after render. */
export function ScrollManager() {
  const location = useLocation();

  useEffect(() => {
    if (location.hash !== '') {
      const id = location.hash.slice(1);
      const target = document.getElementById(id);
      if (target !== null) {
        target.scrollIntoView({ block: 'start' });
        return;
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname, location.hash]);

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
