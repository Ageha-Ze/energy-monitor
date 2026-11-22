'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { KIOSK_HASH, exitOnFullscreenChange, isKioskHash, kioskActive, withoutHash } from '@/lib/kiosk';

// Kiosk mode state is the URL hash; this module only adds browser side effects (history and Fullscreen API).

const CHANGE = 'emon-kiosk-change';
/** True when this page pushed the #kiosk history entry, so leaving goes back instead of adding an entry. */
let pushedEntry = false;
/** True while the page is in fullscreen that this page requested. */
let fullscreenByUs = false;

function notify() {
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener('hashchange', cb);
  window.addEventListener('popstate', cb);
  window.addEventListener(CHANGE, cb);
  return () => {
    window.removeEventListener('hashchange', cb);
    window.removeEventListener('popstate', cb);
    window.removeEventListener(CHANGE, cb);
  };
}

const readHash = () => window.location.hash;

export function useKiosk(): boolean {
  const pathname = usePathname();
  const hash = useSyncExternalStore(subscribe, readHash, () => '');
  return kioskActive(hash, pathname);
}

function leaveFullscreen() {
  if (!fullscreenByUs) return;
  fullscreenByUs = false;
  if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
    document.exitFullscreen().catch(() => {
      // Already left or not allowed; the kiosk layout is gone either way.
    });
  }
}

/** Must be called from a user gesture (click) so the browser allows fullscreen. */
export function enterKiosk(): void {
  if (!isKioskHash(window.location.hash)) {
    window.history.pushState(null, '', KIOSK_HASH);
    pushedEntry = true;
    notify();
  }
  const el = document.documentElement;
  if (document.fullscreenEnabled && !document.fullscreenElement && typeof el.requestFullscreen === 'function') {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => {
        fullscreenByUs = true;
      })
      .catch(() => {
        // Refused (policy, iframe, user setting): kiosk stays as a plain layout mode.
      });
  }
}

export function exitKiosk(): void {
  leaveFullscreen();
  if (!isKioskHash(window.location.hash)) return;
  if (pushedEntry) {
    pushedEntry = false;
    window.history.back();
  } else {
    // Opened directly with #kiosk: drop the hash without leaving the page.
    window.history.replaceState(null, '', withoutHash(window.location.pathname, window.location.search));
    notify();
  }
}

export function toggleKiosk(active: boolean): void {
  if (active) exitKiosk();
  else enterKiosk();
}

/** Esc, leaving browser fullscreen, and the back button all end kiosk mode. Mount once (AppShell). */
export function useKioskEffects(kiosk: boolean): void {
  useEffect(() => {
    if (!kiosk) {
      // Left through the back button or a hash edit: also drop fullscreen and forget the pushed entry.
      pushedEntry = false;
      leaveFullscreen();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) exitKiosk();
    };
    const onFs = () => {
      const fullscreenNow = document.fullscreenElement !== null;
      if (exitOnFullscreenChange({ fullscreenNow, requestedByUs: fullscreenByUs, kiosk: true })) {
        fullscreenByUs = false;
        exitKiosk();
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [kiosk]);
}
