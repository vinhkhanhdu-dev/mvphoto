import { useSyncExternalStore } from 'react';

/** Keep in step with the small-screen breakpoint in styles.css. */
const query = window.matchMedia('(max-width: 900px)');
const subscribe = (notify: () => void) => {
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};

export const useMobile = () => useSyncExternalStore(subscribe, () => query.matches);
