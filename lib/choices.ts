// Rules for a plated order, shared by the guest form, the staff late-booking
// form and the server. Each guest picks a starter, a main and the side served
// with it (included in the price). Dessert is optional.

import type { Course, DietaryFlag, Guest, Menu, MenuItem } from './types';

export const COURSES: { key: Course; label: string; label_fr: string; required: boolean }[] = [
  { key: 'starter', label: 'To begin', label_fr: 'Pour commencer', required: true },
  { key: 'main', label: 'Main course', label_fr: 'Le plat', required: true },
  { key: 'side', label: 'Your side', label_fr: 'Votre accompagnement', required: true },
  { key: 'dessert', label: 'To finish', label_fr: 'Pour finir', required: false },
];

export interface Choice { menuItemId: string; course: string; seat?: number; note?: string | null }
export type Seat = Partial<Record<Course, string | null>>;

export function itemBlockedByDiet(item: Pick<MenuItem, 'allergens' | 'dietary_tags'>, dietary: DietaryFlag[]): boolean {
  const flags = new Set(dietary);
  const allergenMap: Record<string, DietaryFlag> = { shellfish: 'shellfish_allergy', nuts: 'nut_allergy' };
  for (const a of item.allergens) {
    const flag = allergenMap[a];
    if (flag && flags.has(flag)) return true;
  }
  if (flags.has('vegan') && !item.dietary_tags.includes('vegan')) return true;
  if (flags.has('vegetarian') && !item.dietary_tags.includes('vegetarian') && !item.dietary_tags.includes('vegan')) return true;
  if (flags.has('gluten_free') && item.allergens.includes('gluten')) return true;
  if (flags.has('dairy_free') && item.allergens.includes('dairy')) return true;
  return false;
}

export function itemsByCourse(items: MenuItem[], dietary: DietaryFlag[]): Record<Course, MenuItem[]> {
  const map: Record<Course, MenuItem[]> = { starter: [], main: [], dessert: [], side: [], amuse: [] };
  for (const it of items) if (!itemBlockedByDiet(it, dietary)) map[it.course].push(it);
  return map;
}

/** First course this guest still has to choose, or null when the seat is complete. */
export function missingCourse(seat: Seat, available: Record<Course, MenuItem[]>): Course | null {
  return COURSES.find((c) => c.required && available[c.key].length > 0 && !seat[c.key])?.key ?? null;
}

/** Price of a dish as billed. A side is always included with the main. */
export function billedCents(item: { course: string; price_cents: number | null } | undefined | null): number {
  return !item || item.course === 'side' ? 0 : item.price_cents ?? 0;
}

/** Checks the raw list sent by a browser. Returns an error, or null when it is well formed. */
export function choicesShapeError(choices: unknown, coverCount: number): string | null {
  if (!Array.isArray(choices)) return 'invalid choices';
  const seen = new Set<string>();
  for (const c of choices) {
    if (!c || typeof c.menuItemId !== 'string' || typeof c.course !== 'string') return 'invalid choice';
    const seat = c.seat ?? 1;
    if (!Number.isInteger(seat) || seat < 1 || seat > coverCount) return 'seat outside party';
    const key = `${seat}:${c.course}`;
    if (seen.has(key)) return 'duplicate course for a seat';
    seen.add(key);
    if (c.note != null && (typeof c.note !== 'string' || c.note.length > 200)) return 'note too long';
  }
  return null;
}

/** Checks the choices against the menu published for that night. */
export function choicesMenuError(menu: Menu, choices: Choice[], coverCount: number, guest: Pick<Guest, 'dietary_flags'> | null): string | null {
  if (menu.service_type === 'buffet') return choices.length ? 'a buffet night has no dishes to choose' : null;
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const seats: Seat[] = Array.from({ length: coverCount }, () => ({}));
  for (const c of choices) {
    const item = byId.get(c.menuItemId);
    if (!item || item.course !== c.course) return 'a dish is not on this menu';
    seats[(c.seat ?? 1) - 1][item.course] = item.id;
  }
  const available = itemsByCourse(menu.items, guest?.dietary_flags ?? []);
  for (let i = 0; i < seats.length; i++) {
    const m = missingCourse(seats[i], available);
    if (m) return `guest ${i + 1} has no ${m}`;
  }
  return null;
}
