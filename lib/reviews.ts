// Guest reviews. Only a paid dinner can be reviewed, once, after it was
// served. A review is private until the office or the property publishes it,
// and only when the guest agreed to that.

import 'server-only';
import { sendReviewRequestEmail } from './email';
import { reviewUrl } from './links';
import { loadGuestById, sbService } from './supabase';
import { addDays, todayInMarigot } from './time';
import type { Guest, Order } from './types';

export interface Review {
  id: string; order_id: string; guest_id: string | null; service_date: string; rating: number; comment: string | null; display_name: string | null;
  language: string; may_publish: boolean; status: 'pending' | 'published' | 'hidden'; created_at: string; updated_at: string;
}

const SERVED = ['submitted', 'locked', 'served'];
const EXTRA = / \(extra\)$/;

/** Dinner starts at 19:00: a review can be left from 21:00 the same evening. */
export function canReview(o: Pick<Order, 'status' | 'payment_status' | 'service_date'>): boolean {
  return SERVED.includes(o.status) && o.payment_status === 'charged' && Date.now() >= Date.parse(`${addDays(o.service_date, 1)}T01:00:00Z`);
}

export function firstName(name: string | null | undefined): string {
  return (name ?? '').replace(EXTRA, '').trim().split(/\s+/)[0] ?? '';
}

export async function loadReviewTarget(orderId: string): Promise<{ order: Order; guest: Guest | null; review: Review | null } | null> {
  const svc = sbService();
  const { data: order } = await svc.from('orders').select('*').eq('id', orderId).maybeSingle();
  if (!order) return null;
  const [guest, rev] = await Promise.all([
    order.guest_id ? loadGuestById(order.guest_id) : null,
    svc.from('dinner_reviews').select('*').eq('order_id', orderId).maybeSingle(),
  ]);
  return { order: order as Order, guest, review: (rev.data as Review) ?? null };
}

export async function saveReview(orderId: string, input: { rating: unknown; comment: unknown; displayName: unknown; mayPublish: unknown; language: unknown }): Promise<'ok' | 'invalid' | 'not_allowed'> {
  const target = await loadReviewTarget(orderId);
  if (!target || !canReview(target.order)) return 'not_allowed';
  const rating = Number(input.rating);
  const comment = String(input.comment ?? '').trim();
  const name = String(input.displayName ?? '').trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length > 1500 || name.length > 60) return 'invalid';
  // An edited review is checked again before it is public.
  const { error } = await sbService().from('dinner_reviews').upsert({
    order_id: orderId, guest_id: target.order.guest_id, service_date: target.order.service_date, rating, comment: comment || null,
    display_name: name || firstName(target.guest?.guest_name).slice(0, 60) || null, language: input.language === 'fr' ? 'fr' : 'en',
    may_publish: input.mayPublish === true, status: 'pending', moderated_by: null, moderated_at: null, updated_at: new Date().toISOString(),
  }, { onConflict: 'order_id' });
  if (error) throw error;
  return 'ok';
}

/** Past dinners of a stay that can be reviewed, with a link for each. */
export async function loadReviewable(guestId: string): Promise<{ date: string; url: string; done: boolean }[]> {
  const svc = sbService();
  const { data: orders } = await svc.from('orders').select('id, service_date, status, payment_status')
    .eq('guest_id', guestId).eq('payment_status', 'charged').lte('service_date', todayInMarigot()).order('service_date', { ascending: false }).limit(30);
  const list = ((orders ?? []) as any[]).filter(canReview);
  if (!list.length) return [];
  const { data: done, error } = await svc.from('dinner_reviews').select('order_id').in('order_id', list.map((o) => o.id));
  if (error) return []; // reviews are not set up in the database yet
  const ids = new Set((done ?? []).map((r: any) => r.order_id));
  return list.map((o) => ({ date: o.service_date, url: reviewUrl(o.id, o.service_date), done: ids.has(o.id) }));
}

export interface PublicReview { rating: number; comment: string; name: string; date: string }

/** Reviews shown to new guests. Never blocks the page. */
export async function loadPublicReviews(limit = 6): Promise<{ list: PublicReview[]; average: number; count: number }> {
  const none = { list: [], average: 0, count: 0 };
  try {
    const { data, error } = await sbService().from('dinner_reviews').select('rating, comment, display_name, service_date')
      .eq('status', 'published').eq('may_publish', true).order('service_date', { ascending: false }).limit(500);
    if (error || !data?.length) return none;
    return {
      count: data.length,
      average: data.reduce((a, r: any) => a + r.rating, 0) / data.length,
      list: data.filter((r: any) => r.comment).slice(0, limit).map((r: any) => ({ rating: r.rating, comment: r.comment, name: r.display_name || '', date: r.service_date })),
    };
  } catch { return none; }
}

/** The morning after a paid dinner, invite the guest to leave a review. Once per dinner. */
export async function sendReviewRequests(date: string): Promise<number> {
  const svc = sbService();
  const { data, error } = await svc.from('orders').select('*').eq('service_date', date).eq('payment_status', 'charged').in('status', SERVED).is('review_requested_at', null);
  if (error) throw error;
  let sent = 0;
  for (const o of (data ?? []) as Order[]) {
    if (!o.guest_id || !canReview(o)) continue;
    const guest = await loadGuestById(o.guest_id);
    if (!guest?.email || EXTRA.test(guest.guest_name)) continue;
    const { data: rev } = await svc.from('dinner_reviews').select('id').eq('order_id', o.id).maybeSingle();
    if (rev) continue;
    // Claimed first, so two runs can never send the same invitation twice.
    const { data: mine } = await svc.from('orders').update({ review_requested_at: new Date().toISOString() }).eq('id', o.id).is('review_requested_at', null).select('id');
    if (!mine?.length) continue;
    if (await sendReviewRequestEmail(o, guest, reviewUrl(o.id, o.service_date))) sent++;
    else await svc.from('orders').update({ review_requested_at: null }).eq('id', o.id);
  }
  return sent;
}
