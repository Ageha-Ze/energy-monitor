import type { Metadata } from 'next';
import { PanelView } from '@/components/views/PanelView';

export const metadata: Metadata = { title: 'Panel' };

export default function Page() {
  return <PanelView />;
}
