import type { Metadata } from 'next';
import { DiagnosticsView } from '@/components/views/DiagnosticsView';

export const metadata: Metadata = { title: 'Diagnostik' };

export default function Page() {
  return <DiagnosticsView />;
}
