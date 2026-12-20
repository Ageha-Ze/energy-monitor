'use client';
// Range selection state shared by Tren, Kejadian, and Ekspor: presets slide with the clock,
// a custom WIB range is applied explicitly.
import { useCallback, useEffect, useState } from 'react';
import { resolveRangeWindow, toWibInput } from '@/lib/export-range';
import { DEFAULT_RANGE, presetFor, windowFor, type RangeChoice } from '@/lib/ranges';

export interface RangeWindowState {
  choice: RangeChoice;
  choose: (c: RangeChoice) => void;
  fromInput: string;
  toInput: string;
  setFromInput: (v: string) => void;
  setToInput: (v: string) => void;
  applyCustom: () => void;
  /** Current request window, null until the first tick. */
  win: { from: number; to: number } | null;
  /** Periodic refresh in ms; 0 for custom ranges. */
  refreshMs: number;
  error: string | null;
}

export function useRangeWindow(initial: RangeChoice = DEFAULT_RANGE): RangeWindowState {
  const [choice, setChoice] = useState<RangeChoice>(initial);
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [presetWin, setPresetWin] = useState<{ from: number; to: number } | null>(null);
  const [customWin, setCustomWin] = useState<{ from: number; to: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (choice === 'custom') return;
    const update = () => setPresetWin(windowFor(choice, Math.floor(Date.now() / 1000)));
    const first = setTimeout(update, 0);
    const id = setInterval(update, presetFor(choice).refreshS * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [choice]);

  const choose = useCallback(
    (c: RangeChoice) => {
      if (c === 'custom' && fromInput === '' && toInput === '') {
        const now = Math.floor(Date.now() / 1000);
        setFromInput(toWibInput(now - 86400));
        setToInput(toWibInput(now));
      }
      setError(null);
      setChoice(c);
    },
    [fromInput, toInput],
  );

  const applyCustom = useCallback(() => {
    const r = resolveRangeWindow({ mode: 'custom', from: fromInput, to: toInput });
    if (r.ok) {
      setError(null);
      setCustomWin({ from: r.from, to: r.to });
    } else setError(r.message);
  }, [fromInput, toInput]);

  const win = choice === 'custom' ? customWin : presetWin;
  const refreshMs = choice === 'custom' ? 0 : presetFor(choice).refreshS * 1000;
  return { choice, choose, fromInput, toInput, setFromInput, setToInput, applyCustom, win, refreshMs, error };
}
