import type { Metadata } from 'next';
import { ExportView } from '@/components/views/ExportView';

export const metadata: Metadata = { title: 'Ekspor CSV' };

export default function Page() {
  return <ExportView />;
}
