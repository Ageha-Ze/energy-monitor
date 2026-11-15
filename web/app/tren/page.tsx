import type { Metadata } from 'next';
import { TrendView } from '@/components/views/TrendView';

export const metadata: Metadata = { title: 'Tren' };

export default function Page() {
  return <TrendView />;
}
