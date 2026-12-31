// "Who eats what": the dishes of an order grouped by guest, so the kitchen
// sees which side goes with which main.

const RANK: Record<string, number> = { amuse: 0, starter: 1, main: 2, side: 3, dessert: 4 };

export interface Plate { seat: number; dishes: { course: string; name: string; note: string | null }[] }

export interface PlateRow { course: string; seat?: number | null; quantity?: number | null; guest_note?: string | null; menu_items?: any }

export function groupPlates(rows: PlateRow[]): Plate[] {
  const seats = new Map<number, Plate>();
  for (const r of rows) {
    const seat = r.seat ?? 1;
    const mi = Array.isArray(r.menu_items) ? r.menu_items[0] : r.menu_items;
    let p = seats.get(seat);
    if (!p) { p = { seat, dishes: [] }; seats.set(seat, p); }
    const qty = (r.quantity ?? 1) > 1 ? `${r.quantity}× ` : '';
    p.dishes.push({ course: r.course, name: qty + (mi?.name ?? 'Dish'), note: r.guest_note?.trim() || null });
  }
  for (const p of seats.values()) p.dishes.sort((a, b) => (RANK[a.course] ?? 9) - (RANK[b.course] ?? 9));
  return [...seats.values()].sort((a, b) => a.seat - b.seat);
}

/** One line per guest: "Conch Fritters · Royal Oxtail + Plantain (no salt) · Crème Brûlée". */
export function plateLine(p: Plate): string {
  const parts: string[] = [];
  const note = (n: string | null) => (n ? ` (${n})` : '');
  const side = p.dishes.find((d) => d.course === 'side');
  const main = p.dishes.find((d) => d.course === 'main');
  for (const d of p.dishes) {
    if (d === side && main) continue;
    parts.push(d === main && side ? `${d.name} + ${side.name}${note(d.note)}` : `${d.name}${note(d.note)}`);
  }
  return parts.join(' · ');
}
