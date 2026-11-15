import type { Metadata } from 'next';
import { EventsView } from '@/components/views/EventsView';

export const metadata: Metadata = { title: 'Log Kejadian' };

export default function Page() {
  return <EventsView />;
}
