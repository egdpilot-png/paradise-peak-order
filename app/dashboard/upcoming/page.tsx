// Upcoming bookings — the next 14 nights: who has booked dinner, and which
// registered guests have not, so the property can remind them the day before.
// Signed-in back-office users only; guest contact details are limited to the
// office (admin) and the property (property_manager).

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getDashboardUser } from '@/lib/auth';
import { loadUpcoming, UPCOMING_NIGHTS } from '@/lib/upcoming';
import { addDays, todayInMarigot } from '@/lib/time';
import { UpcomingView } from './UpcomingView';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Upcoming bookings · Dinner at the Peak',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

interface Props { searchParams: Promise<{ from?: string | string[] }> }

/** A real calendar date in YYYY-MM-DD form, within the service years. */
function validDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  try { return addDays(v, 0) === v; } catch { return false; }
}

export default async function UpcomingPage({ searchParams }: Props) {
  const user = await getDashboardUser();
  if (!user) redirect('/dashboard/login');

  const params = await searchParams;
  const today = todayInMarigot();
  const from = validDate(params.from) ? params.from : today;
  const showContacts = user.role === 'admin' || user.role === 'property_manager';

  const data = await loadUpcoming(from, { nights: UPCOMING_NIGHTS, showContacts });
  return <UpcomingView data={data} today={today} basePath="/dashboard/upcoming" />;
}
