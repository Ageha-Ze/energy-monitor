// Sidebar menu: one entry per App Router page.

export type NavIcon = 'panel' | 'rooms' | 'trend' | 'table' | 'events' | 'alarm' | 'export' | 'diag';

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Panel', icon: 'panel' },
  { href: '/tren', label: 'Tren', icon: 'trend' },
  { href: '/historical', label: 'Historical Table', icon: 'table' },
  { href: '/kejadian', label: 'Kejadian', icon: 'events' },
  { href: '/alarm', label: 'Alarm', icon: 'alarm' },
  { href: '/ekspor', label: 'Ekspor', icon: 'export' },
];

/** Pages that still exist but are left out of the sidebar (open by URL only). */
export const HIDDEN_ITEMS: readonly NavItem[] = [{ href: '/diagnostik', label: 'Diagnostik', icon: 'diag' }];

/** Root matches only itself; other items also match nested paths. */
export function isActivePath(href: string, pathname: string | null): boolean {
  const p = (pathname ?? '/').replace(/\/+$/, '') || '/';
  if (href === '/') return p === '/';
  return p === href || p.startsWith(`${href}/`);
}

export function navTitle(pathname: string | null): string {
  return [...NAV_ITEMS, ...HIDDEN_ITEMS].find((i) => isActivePath(i.href, pathname))?.label ?? 'Panel';
}
