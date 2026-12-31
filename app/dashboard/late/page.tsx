// Late bookings: add a guest to tonight's dinner after the 10:00 cut-off and
// before 14:00, and take the payment at once. Office and property management.

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { canAct, getDashboardUser } from '@/lib/auth';
import { platesOf, reconcileLateOrders } from '@/lib/late';
import { guestOrigin, payUrl } from '@/lib/links';
import { groupPlates, plateLine } from '@/lib/plates';
import { hasUsableCard, stripeEnabled } from '@/lib/stripe';
import { loadMenuForDate, sbService } from '@/lib/supabase';
import { formatServiceDate, isLateBookingOpen, isPizzaNight, nightKind, todayInMarigot, windowState } from '@/lib/time';
import type { Guest } from '@/lib/types';
import { LateForm, type LateGuest, type LateRow } from './LateForm';
import styles from './late.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Late booking · Dinner at the Peak', robots: { index: false, follow: false } };

export default async function LatePage() {
  const user = await getDashboardUser();
  if (!user) redirect('/dashboard/login');
  if (!canAct(user, 'property_action')) redirect('/dashboard/tonight');

  const date = todayInMarigot();
  try { await reconcileLateOrders(date); } catch (err) { console.error('[late] reconcile', err); }

  const svc = sbService();
  const [menu, guestsRes, ordersRes] = await Promise.all([
    loadMenuForDate(date),
    svc.from('guests').select('*').lte('check_in', date).gt('check_out', date).order('guest_name'),
    svc.from('orders').select('*').eq('service_date', date).neq('status', 'cancelled').order('created_at', { ascending: false }),
  ]);
  if (guestsRes.error) throw guestsRes.error;
  if (ordersRes.error) throw ordersRes.error;
  const guests = (guestsRes.data ?? []) as Guest[];
  const orders = (ordersRes.data ?? []) as any[];
  const booked = new Set(orders.filter((o) => o.status !== 'draft').map((o) => o.room_number));
  const room = (r: string) => (r === 'TBA' || r.startsWith('G-') ? null : r);

  const list: LateGuest[] = guests.map((g) => ({
    id: g.id, name: g.guest_name, room: room(g.room_number), party: g.party_size ?? 1, dietary: g.dietary_flags ?? [],
    allergy: g.allergy_notes ?? null, booked: booked.has(g.room_number),
  }));

  const open = isLateBookingOpen(date);
  const origin = guestOrigin({ headers: await headers() });
  const rows: LateRow[] = await Promise.all(orders.filter((o) => o.entry_channel === 'staff_tablet').map(async (o) => {
    const g = guests.find((x) => x.id === o.guest_id);
    const waiting = o.status === 'draft';
    const url = waiting && open ? payUrl(o.id, date, origin) : null;
    return {
      id: o.id, ref: o.order_ref, name: g?.guest_name ?? 'Guest', room: room(o.room_number), covers: o.cover_count, total: o.total_cents ?? 0,
      status: !waiting ? 'paid' : o.payment_status === 'charging' ? 'charging' : 'waiting',
      retry: String(o.payment_error ?? '').startsWith('Retry pending'),
      error: o.payment_status === 'failed' ? o.payment_error : null,
      plates: groupPlates(await platesOf(o.id)).map(plateLine),
      card: g && hasUsableCard(g) ? `${g.card_brand ?? 'card'} •••• ${g.card_last4 ?? ''}` : null,
      email: g?.email ?? null, url, qr: url ? await QRCode.toDataURL(url, { margin: 1, width: 360 }) : null,
    } as LateRow;
  }));

  const kind = nightKind(date);
  const state = windowState(date);
  const closed = kind === 'closed' ? 'There is no dinner service on Sundays.'
    : state === 'open' ? 'Guests can still book tonight themselves until 10:00. This page opens at 10:00.'
    : !open ? 'Late bookings for tonight closed at 14:00.'
    : !menu ? 'No menu is published for tonight.'
    : !stripeEnabled() ? 'Card payments are not switched on.' : null;

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <p className={styles.eyebrow}>Pirate by Night · The Paradise Peak</p>
          <h1 className={styles.title}>Late booking</h1>
          <p className={styles.sub}>{formatServiceDate(date)} · open from 10:00 to 14:00 · paid at once</p>
        </div>
        <a className={styles.btnGhost} href="/dashboard/tonight">Back to tonight</a>
      </header>
      <LateForm menu={closed ? null : menu} pizza={isPizzaNight(date)} guests={list} rows={rows} closed={closed} joinHref={state === 'open' && kind !== 'closed' ? `${origin}/join` : null} />
    </div>
  );
}
