// Kiosk (full screen) mode of the power system page. State lives in the URL hash so a TV can open it directly.
import { isActivePath } from './nav';

export const KIOSK_HASH = '#kiosk';

/** True for "#kiosk" and "kiosk", ignoring case and surrounding spaces. */
export function isKioskHash(hash: string | null | undefined): boolean {
  if (!hash) return false;
  return hash.trim().replace(/^#/, '').toLowerCase() === 'kiosk';
}

/** Kiosk mode only exists on the power system page. */
export function kioskAllowed(pathname: string | null): boolean {
  return isActivePath('/', pathname);
}

export function kioskActive(hash: string | null | undefined, pathname: string | null): boolean {
  return isKioskHash(hash) && kioskAllowed(pathname);
}

/** Path plus query of a location, without the hash. Used to leave kiosk mode without a history entry. */
export function withoutHash(pathname: string, search: string): string {
  return `${pathname}${search}`;
}

/**
 * What to do when the browser reports a fullscreen change.
 * Leaving fullscreen that this page requested (Esc, browser button) also leaves kiosk mode.
 */
export function exitOnFullscreenChange(opts: { fullscreenNow: boolean; requestedByUs: boolean; kiosk: boolean }): boolean {
  return !opts.fullscreenNow && opts.requestedByUs && opts.kiosk;
}
