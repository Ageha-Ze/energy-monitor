// Change detection for the short highlight on measurement values. Values are never tweened.

/** Placeholder text shown when a value is missing; changes to or from it are not highlighted. */
export const PLACEHOLDER = '-';

/**
 * True when a displayed value really changed between two renders.
 * No highlight on first appearance (null or placeholder before) or when the value disappears.
 */
export function shouldFlash(prev: string | null | undefined, next: string | null | undefined): boolean {
  if (prev == null || next == null) return false;
  if (prev === PLACEHOLDER || next === PLACEHOLDER) return false;
  return prev !== next;
}

export interface FlashState {
  value: string | null;
  /** Increments on every highlighted change; used as a React key to restart the CSS animation. */
  count: number;
}

export function nextFlashState(s: FlashState, value: string | null): FlashState {
  if (s.value === value) return s;
  return { value, count: shouldFlash(s.value, value) ? s.count + 1 : s.count };
}
