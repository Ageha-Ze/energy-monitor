// Shared status tones for LED, cells, and text.
import type { LinkInfo } from './live';

export type Tone = 'ok' | 'warn' | 'crit' | 'idle';

export function linkTone(link: Pick<LinkInfo, 'state'>): Tone {
  switch (link.state) {
    case 'online':
      return 'ok';
    case 'frozen':
      return 'warn';
    case 'offline':
      return 'crit';
    default:
      return 'idle';
  }
}
