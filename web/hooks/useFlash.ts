'use client';
import { useState } from 'react';
import { nextFlashState, type FlashState } from '@/lib/flash';

/**
 * Returns a counter that increases each time the displayed value changes.
 * Use it as a React key with the `flash` class so the highlight animation restarts once per change.
 */
export function useFlash(value: string | null): number {
  const [s, setS] = useState<FlashState>({ value, count: 0 });
  const next = nextFlashState(s, value);
  // Adjusting state while rendering (React docs pattern) avoids an extra effect pass.
  if (next !== s) setS(next);
  return next.count;
}
