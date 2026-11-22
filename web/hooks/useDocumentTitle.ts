'use client';
import { useEffect } from 'react';

/**
 * Keeps document.title at `title`. Next.js writes the metadata title after navigation, so a
 * MutationObserver puts ours back whenever the head changes.
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [title]);
}
