import type { Metadata } from 'next';
import { PowerSystemView } from '@/components/views/PowerSystemView';

export const metadata: Metadata = { title: 'Sistem Daya' };

export default function Page() {
  return <PowerSystemView />;
}
