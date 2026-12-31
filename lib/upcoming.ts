// Upcoming bookings: who has booked dinner for each of the next nights, and
// which registered guests staying that night have not booked yet, so the
// property can remind them the day before.
//
// Read-only. Counting rules match the statement and the guest pages:
//   confirmed booking = order status submitted / locked / served
//   awaiting card     = draft order while the night is still open for booking
//   in house          = check_in <= night < check_out (no dinner on departure day)

import { createClient } from '@supabase/supabase-js';
import 'server-only';
import { groupPlates, plateLine } from './plates';
import {
  MIN_COVERS_ONSITE, addDays, datesBetween, isOrderingOpen, isPizzaNight, nightKind,
  type NightKind,
} from './time';

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
}

export const UPCOMING_NIGHTS = 14;

export interface UpcomingDish { name: string; qty: number; notes: string[] }

export interface UpcomingBooking {
  order_id: string;
  order_ref: string | null;
  guest_name: string | null;
  room: string | null;
  covers: number;
  total_cents: number;
  payment_status: string | null;
  chefs_choice: boolean;
  dishes: UpcomingDish[];
  /** One line per guest: starter, main + side, dessert. */
  plates: string[];
  notes: string | null;
  dietary_flags: string[];
  allergy_notes: string | null;
}

export interface UpcomingGuest {
  guest_id: string;
  guest_name: string | null;
  room: string | null;
  party_size: number;
  check_in: string;
  check_out: string;
  language: 'en' | 'fr';
  /** Null when the guest gave none, or when the viewer's role may not see contact details. */
  email: string | null;
  phone: string | null;
  /** not_booked = nothing for this night; awaiting_card = choices made, card not saved yet. */
  reason: 'not_booked' | 'awaiting_card';
}

export interface UpcomingNight {
  date: string;
  kind: NightKind;
  isPizzaNight: boolean;
  menuPublished: boolean;
  menuTitle: string | null;
  /** Guests can still book or change (before 10:00 on the day). */
  bookingOpen: boolean;
  bookings: UpcomingBooking[];
  toRemind: UpcomingGuest[];
  notDining: { guest_name: string | null; room: string | null }[];
  rooms: number;
  covers: number;
  sales_cents: number;
  /** onsite / delivered once decided or certain; pending while it depends on the 4-cover minimum. */
  format: 'onsite' | 'delivered' | 'pending' | 'closed';
  minCovers: number;
}

export interface Upcoming {
  from: string;
  /** Last night shown (inclusive). */
  to: string;
  nights: UpcomingNight[];
  totals: { nightsWithBookings: number; bookings: number; covers: number; sales_cents: number };
  showContacts: boolean;
}

const CONFIRMED = new Set(['submitted', 'locked', 'served']);
const COURSE_ORDER: Record<string, number> = { amuse: 0, starter: 1, main: 2, side: 3, dessert: 4 };
const PAGE = 1000;

/** Reads every row of a query, 1000 at a time, so a busy fortnight is never silently cut short. */
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < 50 * PAGE; offset += PAGE) {
    const { data, error } = await build(offset, offset + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
  throw new Error('upcoming: too many rows');
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** A room key the site made up at sign-up (guest gave no room) is not a real room. */
function realRoom(room: string | null | undefined, guestId?: string | null): string | null {
  if (!room || room === 'TBA') return null;
  if (guestId && room === `G-${guestId.slice(0, 6).toUpperCase()}`) return null;
  return room;
}

export async function loadUpcoming(from: string, opts: { nights?: number; showContacts: boolean }): Promise<Upcoming> {
  const count = opts.nights ?? UPCOMING_NIGHTS;
  const end = addDays(from, count); // exclusive
  const dates = datesBetween(from, end);
  const sb = admin();

  const guestCols = 'id, guest_name, room_number, party_size, check_in, check_out, language, dietary_flags, allergy_notes'
    + (opts.showContacts ? ', email, phone, whatsapp_number' : '');

  const [orders, guests, skips, menusRes, nightsRes] = await Promise.all([
    fetchAll<any>((a, b) => sb.from('orders')
      .select('id, order_ref, service_date, room_number, guest_id, cover_count, status, entry_channel, notes, total_cents, payment_status')
      .gte('service_date', from).lt('service_date', end)
      .neq('status', 'cancelled')
      .order('service_date').order('id').range(a, b)),
    fetchAll<any>((a, b) => sb.from('guests')
      .select(guestCols)
      .lt('check_in', end).gt('check_out', from)
      .order('id').range(a, b)),
    fetchAll<any>((a, b) => sb.from('guest_night_skips')
      .select('guest_id, service_date')
      .gte('service_date', from).lt('service_date', end)
      .order('service_date').order('guest_id').range(a, b)),
    sb.from('menus').select('service_date, title').eq('is_published', true).gte('service_date', from).lt('service_date', end),
    sb.from('service_nights').select('service_date, service_format').gte('service_date', from).lt('service_date', end),
  ]);
  if (menusRes.error) throw menusRes.error;
  if (nightsRes.error) throw nightsRes.error;

  const guestById = new Map<string, any>(guests.map((g) => [g.id, g]));

  // A booking may point at a guest whose stay dates no longer overlap the window: fetch those by id.
  const missing = [...new Set(orders.map((o) => o.guest_id).filter((id: string | null) => id && !guestById.has(id)))] as string[];
  for (const ids of chunk(missing, 100)) {
    const { data, error } = await sb.from('guests').select(guestCols).in('id', ids);
    if (error) throw error;
    for (const g of (data ?? []) as any[]) guestById.set(g.id, g);
  }

  // Dishes per order (buffet bookings have none).
  const platesByOrder = new Map<string, string[]>();
  const dishesByOrder = new Map<string, Map<string, { name: string; qty: number; course: string; notes: string[] }>>();
  for (const ids of chunk(orders.map((o) => o.id as string), 100)) {
    const items = await fetchAll<any>((a, b) => sb.from('order_items')
      .select('id, order_id, course, quantity, seat, guest_note, menu_items(name)')
      .in('order_id', ids)
      .order('order_id').order('seat').order('id').range(a, b));
    for (const id of ids) platesByOrder.set(id, groupPlates(items.filter((it) => it.order_id === id)).map((p) => `Guest ${p.seat}: ${plateLine(p)}`));
    for (const it of items) {
      const mi = Array.isArray(it.menu_items) ? it.menu_items[0] : it.menu_items;
      const name: string = mi?.name ?? 'Dish';
      const key = `${it.course}|${name}`;
      let perOrder = dishesByOrder.get(it.order_id);
      if (!perOrder) { perOrder = new Map(); dishesByOrder.set(it.order_id, perOrder); }
      let cur = perOrder.get(key);
      if (!cur) { cur = { name, qty: 0, course: it.course, notes: [] }; perOrder.set(key, cur); }
      cur.qty += it.quantity ?? 1;
      const note = typeof it.guest_note === 'string' ? it.guest_note.trim() : '';
      if (note) cur.notes.push(note);
    }
  }

  const skipKeys = new Set(skips.map((s) => `${s.guest_id}|${s.service_date}`));
  const menuByDate = new Map<string, string>(((menusRes.data ?? []) as any[]).map((m) => [m.service_date, m.title ?? '']));
  const formatByDate = new Map<string, string | null>(((nightsRes.data ?? []) as any[]).map((n) => [n.service_date, n.service_format]));

  const nights: UpcomingNight[] = dates.map((date) => {
    const kind = nightKind(date);
    const pizza = isPizzaNight(date);
    const bookingOpen = kind !== 'closed' && isOrderingOpen(date);
    const dayOrders = orders.filter((o) => o.service_date === date);
    const confirmed = dayOrders.filter((o) => CONFIRMED.has(o.status));
    const openDrafts = bookingOpen ? dayOrders.filter((o) => o.status === 'draft') : [];

    const bookings: UpcomingBooking[] = confirmed.map((o) => {
      const g = o.guest_id ? guestById.get(o.guest_id) : null;
      const dishes = [...(dishesByOrder.get(o.id)?.values() ?? [])]
        .sort((a, b) => (COURSE_ORDER[a.course] ?? 9) - (COURSE_ORDER[b.course] ?? 9) || a.name.localeCompare(b.name))
        .map(({ name, qty, notes }) => ({ name, qty, notes }));
      return {
        order_id: o.id,
        order_ref: o.order_ref ?? null,
        guest_name: g?.guest_name ?? null,
        room: realRoom(o.room_number, o.guest_id) ?? realRoom(g?.room_number, g?.id),
        covers: o.cover_count ?? 0,
        total_cents: o.total_cents ?? 0,
        payment_status: o.payment_status ?? null,
        chefs_choice: o.entry_channel === 'chef_choice',
        dishes,
        plates: platesByOrder.get(o.id) ?? [],
        notes: o.notes ?? null,
        dietary_flags: (g?.dietary_flags ?? []) as string[],
        allergy_notes: g?.allergy_notes ?? null,
      };
    }).sort((a, b) => (a.guest_name ?? a.room ?? '').localeCompare(b.guest_name ?? b.room ?? ''));

    // Who is covered. A room holds one booking per night, so a second registration for the
    // same room is covered by the first one's booking (or its pending choice) and is not reminded.
    // 'TBA' is a placeholder shared by several guests, never a room match.
    const roomKey = (r: string | null | undefined) => (r && r !== 'TBA' ? r : null);
    const bookedGuestIds = new Set(confirmed.map((o) => o.guest_id).filter(Boolean));
    const roomsOf = (list: any[]) => new Set(list.flatMap((o) => [roomKey(o.room_number), roomKey(o.guest_id ? guestById.get(o.guest_id)?.room_number : null)]).filter(Boolean));
    const bookedRooms = roomsOf(confirmed);
    const draftGuestIds = new Set(openDrafts.map((o) => o.guest_id).filter(Boolean));
    const draftRooms = roomsOf(openDrafts);

    const inHouse = guests.filter((g) => g.check_in <= date && date < g.check_out);
    const toRemind: UpcomingGuest[] = [];
    const notDining: UpcomingNight['notDining'] = [];
    if (kind !== 'closed') {
      for (const g of inHouse) {
        if (bookedGuestIds.has(g.id) || bookedRooms.has(roomKey(g.room_number))) continue;
        const awaitingCard = draftGuestIds.has(g.id);
        if (!awaitingCard && draftRooms.has(roomKey(g.room_number))) continue;
        if (!awaitingCard && skipKeys.has(`${g.id}|${date}`)) {
          notDining.push({ guest_name: g.guest_name ?? null, room: realRoom(g.room_number, g.id) });
          continue;
        }
        toRemind.push({
          guest_id: g.id,
          guest_name: g.guest_name ?? null,
          room: realRoom(g.room_number, g.id),
          party_size: g.party_size ?? 1,
          check_in: g.check_in,
          check_out: g.check_out,
          language: g.language === 'fr' ? 'fr' : 'en',
          email: opts.showContacts ? (g.email ?? null) : null,
          phone: opts.showContacts ? (g.phone ?? g.whatsapp_number ?? null) : null,
          reason: awaitingCard ? 'awaiting_card' : 'not_booked',
        });
      }
      toRemind.sort((a, b) => (a.guest_name ?? '').localeCompare(b.guest_name ?? ''));
    }

    const covers = bookings.reduce((s, b) => s + b.covers, 0);
    const stored = formatByDate.get(date);
    const format: UpcomingNight['format'] = kind === 'closed' ? 'closed'
      : pizza ? 'delivered'
      : stored === 'onsite' || stored === 'delivered' ? stored
      : bookingOpen ? 'pending'
      : covers >= MIN_COVERS_ONSITE ? 'onsite' : 'delivered';

    return {
      date, kind, isPizzaNight: pizza,
      menuPublished: menuByDate.has(date),
      menuTitle: menuByDate.get(date) || null,
      bookingOpen,
      bookings, toRemind, notDining,
      rooms: bookings.length,
      covers,
      sales_cents: bookings.reduce((s, b) => s + b.total_cents, 0),
      format,
      minCovers: MIN_COVERS_ONSITE,
    };
  });

  return {
    from,
    to: dates[dates.length - 1] ?? from,
    nights,
    totals: {
      nightsWithBookings: nights.filter((n) => n.bookings.length > 0).length,
      bookings: nights.reduce((s, n) => s + n.bookings.length, 0),
      covers: nights.reduce((s, n) => s + n.covers, 0),
      sales_cents: nights.reduce((s, n) => s + n.sales_cents, 0),
    },
    showContacts: opts.showContacts,
  };
}
