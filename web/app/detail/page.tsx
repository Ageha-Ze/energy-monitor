import type { Metadata } from 'next';
import { DetailView } from '@/components/views/DetailView';

export const metadata: Metadata = { title: 'Detail' };

export default function Page() {
  return <DetailView />;
}
