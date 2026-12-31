// Same-day bookings added by the office or Paradise Peak management between
// 10:00 and 14:00. A late booking is saved as a draft, which the kitchen does
// not count, and becomes a real booking only once it has been paid:
//   - on the guest's saved card, charged at once with their agreement, or
//   - by the guest, on Stripe's page, through a payment link or QR code.

import { choicesMenuError, choicesShapeError, type Choice } from './choices';
import { sendBookingEmail, sendLateBookingAlert } from './email';
import { payUrl } from './links';
import { chargeOne, stayUrlFor, withItems } from './payments';
import { groupPlates, plateLine } from './plates';
import { createPaymentPage, expirePaymentPage, getPaymentPage, hasUsableCard, stripeEnabled, type PaymentPage } from './stripe';
import { loadGuestById, loadMenuForDate, loadOrderForRoomDate, sbService, upsertOrder } from './supabase';
import { addDays, hardLockAt, isLateBookingOpen, todayInMarigot } from './time';
import type { DietaryFlag, Guest, Order } from './types';

const ACTIVE = ['submitted', 'locked', 'served'];
const UNPAID = ['none', 'failed'];

/** A problem the person at the screen can act on. */
export class LateError extends Error {
  status: number;
  constructor(message: string, status = 409) { super(message); this.name = 'LateError'; this.status = status; }
}

const CLOSED = 'Late bookings are open from 10:00 to 14:00 on the day of the dinner.';

async function loadOrder(id: string): Promise<Order | null> {
  const { data } = await sbService().from('orders').select('*').eq('id', id).maybeSingle();
  return data ? (await withItems([data]))[0] : null;
}

export async function loadLateOrder(id: string): Promise<{ order: Order; guest: Guest } | null> {
  const order = await loadOrder(id);
  if (!order || order.entry_channel !== 'staff_tablet' || !order.guest_id) return null;
  const guest = await loadGuestById(order.guest_id);
  return guest ? { order, guest } : null;
}

export async function platesOf(orderId: string) {
  const { data } = await sbService().from('order_items').select('course, seat, quantity, guest_note, menu_items(name, name_fr)').eq('order_id', orderId);
  return (data ?? []) as any[];
}

// ---------------------------------------------------------------------------
// Who is it for
// ---------------------------------------------------------------------------

export type LateGuestInput =
  | { kind: 'existing'; id: string; extra?: boolean }
  | { kind: 'new'; name: string; email?: string; phone?: string; room?: string; checkOut?: string; language?: string; partySize?: number; dietary?: string[]; allergyNotes?: string };

const FLAGS = new Set<string>(['vegetarian', 'vegan', 'gluten_free', 'dairy_free', 'nut_allergy', 'shellfish_allergy', 'pescatarian', 'halal', 'kosher', 'no_pork', 'no_alcohol', 'other']);

/** The database holds one booking per room and night: a second one for the same room is filed as "12 (2)". */
async function freeRoomKey(room: string, date: string): Promise<string> {
  const svc = sbService();
  const [g, o] = await Promise.all([
    svc.from('guests').select('room_number').lte('check_in', date).gt('check_out', date),
    svc.from('orders').select('room_number').eq('service_date', date),
  ]);
  if (g.error) throw g.error;
  if (o.error) throw o.error;
  const taken = new Set([...(g.data ?? []), ...(o.data ?? [])].map((r: any) => r.room_number));
  if (!taken.has(room)) return room;
  for (let n = 2; n < 50; n++) if (!taken.has(`${room} (${n})`)) return `${room} (${n})`;
  throw new LateError('Too many bookings for this room tonight.');
}

async function insertGuest(row: Record<string, unknown>, room: string | null): Promise<Guest> {
  const svc = sbService();
  const { data, error } = await svc.from('guests').insert({ ...row, room_number: room ?? 'TBA', source: 'kitchen' }).select('*').single();
  if (error || !data) throw error ?? new Error('guest insert failed');
  if (room) return data as Guest;
  const key = `G-${data.id.slice(0, 6).toUpperCase()}`;
  const { error: e2 } = await svc.from('guests').update({ room_number: key }).eq('id', data.id);
  if (e2) throw e2;
  return { ...data, room_number: key } as Guest;
}

function newGuestRow(input: Extract<LateGuestInput, { kind: 'new' }>, date: string): Record<string, unknown> {
  const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const name = text(input.name, 80);
  const email = text(input.email, 120).toLowerCase();
  const phone = text(input.phone, 40);
  const checkOut = text(input.checkOut, 10) || addDays(date, 1);
  if (name.length < 2) throw new LateError('Enter the guest name.', 400);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new LateError('This email address does not look right.', 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkOut) || checkOut <= date || checkOut > addDays(date, 90)) throw new LateError('The departure date must be after today.', 400);
  return {
    guest_name: name, email: email || null, phone: phone || null, whatsapp_number: phone || null,
    check_in: date, check_out: checkOut, party_size: Math.min(8, Math.max(1, Math.trunc(Number(input.partySize) || 1))),
    dietary_flags: (Array.isArray(input.dietary) ? input.dietary : []).filter((f) => FLAGS.has(f)) as DietaryFlag[],
    allergy_notes: text(input.allergyNotes, 500) || null, language: input.language === 'fr' ? 'fr' : 'en',
    notify_preferences: ['email'],
  };
}

// ---------------------------------------------------------------------------
// Save, charge, cancel
// ---------------------------------------------------------------------------

export interface LateOrderInput { guest: LateGuestInput; menuId: string; coverCount: number; notes?: string | null; choices: Choice[] }

export async function saveLateOrder(input: LateOrderInput, actor: string): Promise<{ order: Order; guest: Guest }> {
  const date = todayInMarigot();
  if (!isLateBookingOpen(date)) throw new LateError(CLOSED);
  if (!stripeEnabled()) throw new LateError('Card payments are not switched on.');
  if (!Number.isInteger(input.coverCount) || input.coverCount < 1 || input.coverCount > 8) throw new LateError('Choose between 1 and 8 covers.', 400);

  const menu = await loadMenuForDate(date);
  if (!menu) throw new LateError('No menu is published for tonight.');
  if (menu.id !== input.menuId) throw new LateError('Tonight\u2019s menu has just changed. Reload the page.');
  const shape = choicesShapeError(input.choices, input.coverCount);
  if (shape) throw new LateError(shape, 400);

  // Everything is checked before a guest record is created.
  const g = input.guest;
  let guest: Guest;
  if (g.kind === 'new') {
    const row = newGuestRow(g, date);
    const wrong = choicesMenuError(menu, input.choices, input.coverCount, row as unknown as Guest);
    if (wrong) throw new LateError(wrong, 400);
    const room = String(g.room ?? '').trim().slice(0, 20);
    guest = await insertGuest(row, room ? await freeRoomKey(room, date) : null);
  } else {
    const found = await loadGuestById(g.id);
    if (!found) throw new LateError('Guest not found.', 404);
    if (!found.check_in || !found.check_out || date < found.check_in || date >= found.check_out) throw new LateError('This guest is not staying tonight.');
    const wrong = choicesMenuError(menu, input.choices, input.coverCount, found);
    if (wrong) throw new LateError(wrong, 400);
    const before = await loadOrderForRoomDate(found.room_number, date);
    if (before && ACTIVE.includes(before.status)) {
      if (!g.extra) throw new LateError('This room already has a confirmed dinner tonight. Choose "extra diners" to add people to it.');
      // Extra diners are billed separately, so the paid booking is never touched.
      guest = await insertGuest({
        guest_name: `${found.guest_name} (extra)`, email: found.email ?? null, phone: found.phone ?? null, whatsapp_number: found.whatsapp_number ?? null,
        check_in: date, check_out: addDays(date, 1), party_size: input.coverCount, dietary_flags: found.dietary_flags, allergy_notes: found.allergy_notes,
        language: found.language, notify_preferences: ['email'],
        stripe_customer_id: found.stripe_customer_id ?? null, stripe_payment_method_id: found.stripe_payment_method_id ?? null,
        stripe_livemode: found.stripe_livemode ?? null, card_brand: found.card_brand ?? null, card_last4: found.card_last4 ?? null, card_exp: found.card_exp ?? null,
        terms_accepted_at: found.terms_accepted_at ?? null,
      }, await freeRoomKey(found.room_number, date));
    } else {
      if (before?.entry_channel === 'staff_tablet') {
        if (before.guest_id !== found.id) throw new LateError('Another late booking for this room is waiting for payment. Finish or discard it first.');
        await closePaymentPage(before);
      }
      if (before && !UNPAID.includes(before.payment_status ?? 'none')) throw new LateError('A payment is in progress for this booking. Wait a moment and reload.');
      guest = found;
    }
  }

  const order = await upsertOrder({
    room: guest.room_number, guestId: guest.id, menuId: menu.id, serviceDate: date, coverCount: input.coverCount,
    notes: String(input.notes ?? '').trim().slice(0, 500) || undefined, choices: input.choices, entryChannel: 'staff_tablet', status: 'draft', paymentStatus: 'none',
  });
  const svc = sbService();
  const { error } = await svc.from('orders').update({ added_by: actor }).eq('id', order.id);
  if (error) throw error;
  await svc.from('guest_night_skips').delete().eq('guest_id', guest.id).eq('service_date', date);
  // A payment page opened for the previous amount in the same instant is closed too.
  const saved = await loadOrder(order.id);
  if (!saved) throw new Error('order reload failed');
  if (saved.stripe_checkout_session_id) await closePaymentPage(saved);
  if ((saved.total_cents ?? 0) <= 0) throw new LateError('This order has no price, so it cannot be charged. Check the menu prices.');
  return { order: saved, guest };
}

/** Charge the guest's saved card now. Staff confirm the guest agreed. */
export async function chargeLateOrder(orderId: string): Promise<{ paid: boolean; message: string }> {
  const found = await loadLateOrder(orderId);
  if (!found) throw new LateError('Booking not found.', 404);
  const { order, guest } = found;
  if (order.payment_status === 'charged') return { paid: true, message: 'Already paid.' };
  const resuming = order.payment_status === 'charging';
  if (order.status !== 'draft') throw new LateError('This booking can no longer be charged.');
  if (!isLateBookingOpen(order.service_date)) throw new LateError(CLOSED);
  if (!hasUsableCard(guest)) throw new LateError('This guest has no saved card. Use the payment link.');
  if (resuming && !order.payment_error?.startsWith('Retry pending')) throw new LateError('A payment is already in progress. Wait a moment and reload.');
  await closePaymentPage(order);

  const line = await chargeOne(order.id, [order.payment_status ?? 'none'], guest, { late: true });
  if (line?.result === 'charged') {
    await announce(order.id);
    return { paid: true, message: 'Paid.' };
  }
  const now = await loadOrder(order.id);
  if (now?.payment_status === 'charging') return { paid: false, message: 'Stripe did not answer. Press "Charge" again to check: the card cannot be charged twice.' };
  return { paid: false, message: `The card was not charged${now?.payment_error ? `: ${now.payment_error}` : '.'} Use the payment link instead.` };
}

export async function discardLateOrder(orderId: string): Promise<void> {
  const found = await loadLateOrder(orderId);
  if (!found) throw new LateError('Booking not found.', 404);
  await closePaymentPage(found.order);
  const { data, error } = await sbService().from('orders')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', orderId).eq('status', 'draft').in('payment_status', UNPAID).select('id');
  if (error) throw error;
  if (!data?.length) throw new LateError('This booking is paid or being paid, so it cannot be discarded.');
  // A guest record created only for this booking goes with it: otherwise it
  // would show as an unanswered room tonight.
  const svc = sbService();
  const { guest, order } = found;
  const age = Date.parse((order as any).created_at) - Date.parse((guest as any).created_at);
  if (guest.source !== 'kitchen' || !(age >= 0 && age < 60_000)) return;
  const { count } = await svc.from('orders').select('id', { count: 'exact', head: true }).eq('guest_id', guest.id).neq('id', orderId);
  if (count !== 0) return;
  await svc.from('orders').delete().eq('id', orderId).eq('status', 'cancelled').in('payment_status', UNPAID);
  await svc.from('guests').delete().eq('id', guest.id);
}

// ---------------------------------------------------------------------------
// Payment link
// ---------------------------------------------------------------------------

/** Address of Stripe's page for this booking: the one already open, or a new one. */
export async function openPaymentPage(orderId: string, origin: string): Promise<string> {
  const found = await loadLateOrder(orderId);
  if (!found) throw new LateError('Booking not found.', 404);
  const { order, guest } = found;
  if (order.status !== 'draft' || !UNPAID.includes(order.payment_status ?? 'none')) throw new LateError('This booking is no longer waiting for payment.');
  if (!isLateBookingOpen(order.service_date)) throw new LateError(CLOSED);

  if (order.stripe_checkout_session_id) {
    const page = await getPaymentPage(order.stripe_checkout_session_id);
    if (page.paid) { await settle(order, page); throw new LateError('This booking has just been paid.'); }
    if (page.status === 'open' && page.url && page.amount === order.total_cents) return page.url;
    await closePaymentPage(order);
  }

  const link = payUrl(order.id, order.service_date, origin);
  const page = await createPaymentPage(order, guest, {
    successUrl: `${link}/done?session_id={CHECKOUT_SESSION_ID}`, cancelUrl: link, closesAt: hardLockAt(order.service_date),
  });
  // Only one payment page per booking: if another was opened meanwhile, or the
  // booking changed, this one is closed again.
  const { data } = await sbService().from('orders').update({ stripe_checkout_session_id: page.id })
    .eq('id', order.id).is('stripe_checkout_session_id', null).eq('status', 'draft').in('payment_status', UNPAID).eq('total_cents', order.total_cents ?? 0).select('id');
  if (!data?.length) {
    await expirePaymentPage(page.id);
    throw new LateError('The booking has just changed. Please try again.');
  }
  return page.url!;
}

/** Close the open payment page before editing, charging or discarding. Throws if it was already paid. */
async function closePaymentPage(order: Order): Promise<void> {
  const id = order.stripe_checkout_session_id;
  if (!id) return;
  let page = await getPaymentPage(id);
  if (page.status === 'open') {
    try { await expirePaymentPage(id); } catch { page = await getPaymentPage(id); if (page.status === 'open') throw new LateError('The payment page could not be closed. Please try again.'); }
  }
  if (page.paid) { await settle(order, page); throw new LateError('The guest has just paid this booking.'); }
  await sbService().from('orders').update({ stripe_checkout_session_id: null }).eq('id', order.id).eq('stripe_checkout_session_id', id);
}

/** Record a completed payment page. Safe to call any number of times. */
async function settle(order: Order, page: PaymentPage): Promise<boolean> {
  if (!page.paid || page.orderId !== order.id) return false;
  const svc = sbService();
  const { data, error } = await svc.from('orders').update({
    status: 'submitted', submitted_at: new Date().toISOString(), cancelled_at: null,
    payment_status: 'charged', charged_at: new Date().toISOString(), stripe_payment_intent_id: page.paymentIntentId, payment_error: null,
  }).eq('id', order.id).neq('payment_status', 'charged').select('*');
  if (error) throw error;
  if (!data?.length) {
    const now = await loadOrder(order.id);
    if (now?.stripe_payment_intent_id && now.stripe_payment_intent_id !== page.paymentIntentId) {
      console.error('[late] second payment received', order.order_ref, page.paymentIntentId);
      const guest = await loadGuestById(order.guest_id!);
      if (guest) await sendLateBookingAlert(now, guest, [], `This booking was paid twice. Refund payment ${page.paymentIntentId} in Stripe.`);
    }
    return true;
  }
  const paid = data[0] as any;
  await svc.from('guests').update({ terms_accepted_at: new Date().toISOString() }).eq('id', order.guest_id!).is('terms_accepted_at', null);
  if (page.email) await svc.from('guests').update({ email: page.email }).eq('id', order.guest_id!).is('email', null);
  await announce(order.id, paid.total_cents !== page.amount ? `The amount paid (${(page.amount / 100).toFixed(2)} €) differs from the booking total (${((paid.total_cents ?? 0) / 100).toFixed(2)} €).` : undefined);
  return true;
}

/** Back from Stripe. True when the booking is paid. */
export async function confirmPaymentPage(orderId: string, sessionId: string): Promise<boolean> {
  const found = await loadLateOrder(orderId);
  if (!found) return false;
  return settle(found.order, await getPaymentPage(sessionId));
}

/**
 * Picks up payments whose guest never came back from Stripe's page (closed tab,
 * lost signal), and card charges that were interrupted. Runs when the office
 * pages load and once after 14:00.
 */
export async function reconcileLateOrders(date: string): Promise<number> {
  if (!stripeEnabled()) return 0;
  const { data, error } = await sbService().from('orders').select('*').eq('service_date', date).eq('entry_channel', 'staff_tablet')
    .in('status', ['draft', 'cancelled']).neq('payment_status', 'charged');
  if (error) throw error;
  let settled = 0;
  for (const o of (data ?? []) as Order[]) {
    try {
      if (o.stripe_checkout_session_id) {
        const page = await getPaymentPage(o.stripe_checkout_session_id);
        if (page.paid) { if (await settle(o, page)) settled++; continue; }
      }
      const stale = Date.now() - new Date((o as any).updated_at).getTime() > 5 * 60_000;
      if (o.status === 'draft' && o.payment_status === 'charging' && stale) {
        const line = await chargeOne(o.id, ['charging'], null, { late: true });
        if (line?.result === 'charged') { await announce(o.id); settled++; }
      }
    } catch (err) { console.error('[late] reconcile failed', o.order_ref, err); }
  }
  return settled;
}

/** Confirmation to the guest and a note to the kitchen office. Never blocks the booking. */
async function announce(orderId: string, warning?: string): Promise<void> {
  try {
    const found = await loadLateOrder(orderId);
    if (!found) return;
    const plates = groupPlates(await platesOf(orderId)).map((p) => `Guest ${p.seat}: ${plateLine(p)}`);
    const stayUrl = await stayUrlFor(found.guest);
    if (stayUrl) await sendBookingEmail(found.order, found.guest, stayUrl, 'late');
    await sendLateBookingAlert(found.order, found.guest, plates, warning);
  } catch (err) { console.error('[late] emails failed', err); }
}
