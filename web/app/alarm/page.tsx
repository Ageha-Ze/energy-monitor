import type { Metadata } from 'next';
import { AlarmView } from '@/components/views/AlarmView';

export const metadata: Metadata = { title: 'Alarm' };

export default function Page() {
  return <AlarmView />;
}
