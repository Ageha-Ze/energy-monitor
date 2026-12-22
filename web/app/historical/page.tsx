import type { Metadata } from 'next';
import { HistoricalView } from '@/components/views/HistoricalView';

export const metadata: Metadata = { title: 'Historical Table' };

export default function Page() {
  return <HistoricalView />;
}
