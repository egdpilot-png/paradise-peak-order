'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { COURSES, billedCents, itemsByCourse, missingCourse, type Seat } from '@/lib/choices';
import type { DietaryFlag, Menu } from '@/lib/types';
import { BUFFET_PRICE_CENTS, formatEuro } from '@/lib/time';
import styles from './late.module.css';

export interface LateGuest { id: string; name: string; room: string | null; party: number; dietary: DietaryFlag[]; allergy: string | null; booked: boolean }
export interface LateRow {
  id: string; ref: string; name: string; room: string | null; covers: number; total: number; status: 'waiting' | 'charging' | 'paid'; retry: boolean;
  error: string | null; plates: string[]; card: string | null; email: string | null; url: string | null; qr: string | null;
}

const FLAGS: [DietaryFlag, string][] = [
  ['vegetarian', 'Vegetarian'], ['vegan', 'Vegan'], ['pescatarian', 'Pescatarian'], ['gluten_free', 'Gluten-free'], ['dairy_free', 'Dairy-free'],
  ['nut_allergy', 'Nut allergy'], ['shellfish_allergy', 'Shellfish allergy'], ['no_pork', 'No pork'], ['no_alcohol', 'No alcohol'], ['halal', 'Halal'],
];
const COURSE_NAME: Record<string, string> = { starter: 'Starter', main: 'Main', side: 'Side (included)', dessert: 'Dessert (optional)' };
const NO_FLAGS: DietaryFlag[] = [];
const BLANK = { name: '', room: '', email: '', phone: '', checkOut: '', language: 'en', allergyNotes: '' };

async function post(body: unknown): Promise<any> {
  const res = await fetch('/api/dashboard/late', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? 'Something went wrong. Reload the page and check the list before trying again.');
  return j;
}

export function LateForm({ menu, pizza, guests, rows, closed, joinHref }: { menu: Menu | null; pizza: boolean; guests: LateGuest[]; rows: LateRow[]; closed: string | null; joinHref: string | null }) {
  const router = useRouter();
  const waiting = rows.some((r) => r.status !== 'paid');

  // A guest may be paying on their phone: keep the list current.
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(id);
  }, [waiting, router]);

  return (
    <>
      {rows.length > 0 && (
        <section className={styles.section} aria-labelledby="late-list">
          <h2 id="late-list" className={styles.h2}>Late bookings tonight</h2>
          {rows.map((r) => <Row key={r.id} r={r} />)}
        </section>
      )}
      {closed || !menu ? (
        <p className={styles.closed}>{closed}{joinHref && <> <a href={joinHref} target="_blank" rel="noreferrer">Open guest registration</a></>}</p>
      ) : (
        <NewBooking menu={menu} pizza={pizza} guests={guests} onSaved={() => { router.refresh(); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
      )}
    </>
  );
}

function NewBooking({ menu, pizza, guests, onSaved }: { menu: Menu; pizza: boolean; guests: LateGuest[]; onSaved: () => void }) {
  const [who, setWho] = useState('');
  const [f, setF] = useState(BLANK);
  const [flags, setFlags] = useState<DietaryFlag[]>([]);
  const [covers, setCovers] = useState(2);
  const [seats, setSeats] = useState<Seat[]>([{}, {}]);
  const [notes, setNotes] = useState<string[]>(['', '']);
  const [tableNote, setTableNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNew = who === 'new';
  const guest = guests.find((g) => g.id === who) ?? null;
  const dietary = isNew ? flags : guest?.dietary ?? NO_FLAGS;
  const available = useMemo(() => itemsByCourse(menu.items, dietary), [menu.items, dietary]);
  const buffet = menu.service_type === 'buffet';
  const seatTotal = (s: Seat) => COURSES.reduce((a, c) => a + billedCents(menu.items.find((i) => i.id === s[c.key])), 0);
  const total = buffet ? (menu.cover_price_cents ?? BUFFET_PRICE_CENTS) * covers : seats.reduce((a, s) => a + seatTotal(s), 0);

  function resize(n: number) {
    n = Math.min(8, Math.max(1, Math.trunc(n) || 1));
    setCovers(n);
    setSeats((p) => Array.from({ length: n }, (_, i) => p[i] ?? {}));
    setNotes((p) => Array.from({ length: n }, (_, i) => p[i] ?? ''));
  }
  function pick(id: string) {
    setWho(id); setError(null);
    setSeats((p) => p.map(() => ({})));
    const g = guests.find((x) => x.id === id);
    if (g) resize(g.booked ? 1 : g.party);
  }
  function toggle(flag: DietaryFlag) {
    setFlags((p) => (p.includes(flag) ? p.filter((x) => x !== flag) : [...p, flag]));
    setSeats((p) => p.map(() => ({})));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!who) { setError('Choose the guest first.'); return; }
    if (!buffet) {
      const i = seats.findIndex((s) => missingCourse(s, available));
      if (i >= 0) { setError(`Guest ${i + 1} still needs a ${pizza ? 'pizza' : missingCourse(seats[i], available)}.`); return; }
    }
    setBusy(true);
    try {
      await post({
        action: 'save', menuId: menu.id, coverCount: covers, notes: tableNote,
        guest: isNew ? { kind: 'new', ...f, partySize: covers, dietary: flags } : { kind: 'existing', id: who, extra: guest?.booked },
        choices: buffet ? [] : seats.flatMap((s, i) => COURSES.filter((c) => s[c.key]).map((c) => ({ menuItemId: s[c.key], course: c.key, seat: i + 1, note: c.key === 'main' ? notes[i].trim() || null : null }))),
      });
      setWho(''); setF(BLANK); setFlags([]); setSeats([{}, {}]); setNotes(['', '']); setCovers(2); setTableNote('');
      onSaved();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const field = (key: keyof typeof BLANK, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={styles.field}><span>{label}</span><input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...props} /></label>
  );

  return (
    <form onSubmit={save} className={styles.section}>
      <h2 className={styles.h2}>1. Who is it for?</h2>
      <label className={styles.field}>
        <span>Guest</span>
        <select value={who} onChange={(e) => pick(e.target.value)}>
          <option value="">Choose…</option>
          <option value="new">New guest, not registered</option>
          {guests.some((g) => !g.booked) && <optgroup label="Staying tonight, no dinner booked">
            {guests.filter((g) => !g.booked).map((g) => <option key={g.id} value={g.id}>{g.name}{g.room ? ` · room ${g.room}` : ''}</option>)}
          </optgroup>}
          {guests.some((g) => g.booked) && <optgroup label="Already booked: add extra diners">
            {guests.filter((g) => g.booked).map((g) => <option key={g.id} value={g.id}>{g.name}{g.room ? ` · room ${g.room}` : ''}</option>)}
          </optgroup>}
        </select>
      </label>
      {guest?.booked && <p className={styles.hint}>The existing booking stays as it is. Add only the extra people here: they are paid separately.</p>}
      {guest && (guest.dietary.length > 0 || guest.allergy) && <p className={styles.alert}><strong>Diet and allergies:</strong> {[guest.dietary.join(', ').replace(/_/g, ' '), guest.allergy].filter(Boolean).join('. ')}</p>}
      {isNew && (
        <>
          <div className={styles.grid}>
            {field('name', 'Name', { required: true, maxLength: 80, autoComplete: 'off' })}
            {field('room', 'Room (optional)', { maxLength: 20 })}
            {field('email', 'Email (for the receipt)', { type: 'email' })}
            {field('phone', 'Phone (optional)', { type: 'tel' })}
            {field('checkOut', 'Departure (optional)', { type: 'date' })}
            <label className={styles.field}><span>Language</span>
              <select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}><option value="en">English</option><option value="fr">French</option></select>
            </label>
          </div>
          <fieldset className={styles.flags}><legend>Diet and allergies</legend>
            {FLAGS.map(([k, label]) => <label key={k}><input type="checkbox" checked={flags.includes(k)} onChange={() => toggle(k)} /> {label}</label>)}
          </fieldset>
          {field('allergyNotes', 'Other allergies, or details for the chef', { maxLength: 500 })}
        </>
      )}

      <h2 className={styles.h2}>2. What will they eat?</h2>
      <p className={styles.hint}>{menu.title}{buffet ? ` · ${formatEuro(menu.cover_price_cents ?? BUFFET_PRICE_CENTS)} per adult` : ''}</p>
      <label className={`${styles.field} ${styles.short}`}><span>{guest?.booked ? 'Extra diners' : 'Adults dining'}</span>
        <input type="number" min={1} max={8} value={covers} onChange={(e) => resize(Number(e.target.value))} />
      </label>
      {!buffet && seats.map((s, i) => (
        <fieldset key={i} className={styles.seat}>
          <legend>Guest {i + 1}</legend>
          <div className={styles.grid}>
            {COURSES.filter((c) => available[c.key].length > 0).map((c) => (
              <label key={c.key} className={styles.field}><span>{pizza && c.key === 'main' ? 'Pizza' : COURSE_NAME[c.key]}</span>
                <select value={s[c.key] ?? ''} onChange={(e) => { const v = e.target.value || null; setError(null); setSeats((p) => p.map((x, k) => (k === i ? { ...x, [c.key]: v } : x))); }}>
                  <option value="">{c.required ? 'Choose…' : 'No dessert'}</option>
                  {available[c.key].map((d) => <option key={d.id} value={d.id}>{d.name}{c.key !== 'side' && d.price_cents != null ? ` · ${formatEuro(d.price_cents)}` : ''}</option>)}
                </select>
              </label>
            ))}
            <label className={styles.field}><span>Cooking or preference</span>
              <input value={notes[i]} maxLength={200} onChange={(e) => { const v = e.target.value; setNotes((p) => p.map((n, k) => (k === i ? v : n))); }} />
            </label>
          </div>
        </fieldset>
      ))}
      <label className={styles.field}><span>Note for the table (optional)</span><input value={tableNote} maxLength={500} onChange={(e) => setTableNote(e.target.value)} /></label>

      <div className={styles.total}><span>Total</span><strong>{formatEuro(total)}</strong></div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className={styles.btn} disabled={busy}>{busy ? 'Saving…' : 'Continue to payment'}</button>
      <p className={styles.hint}>Nothing is charged yet. The booking is confirmed to the kitchen only once it is paid.</p>
    </form>
  );
}

function Row({ r }: { r: LateRow }) {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(action: string, okText: string) {
    setBusy(action); setMsg(null);
    try {
      const j = await post({ action, orderId: r.id, agreed });
      setMsg(action === 'charge' ? { ok: j.paid, text: j.message } : { ok: true, text: okText });
    } catch (err: any) { setMsg({ ok: false, text: err.message }); } finally { setBusy(null); router.refresh(); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(r.url!); setMsg({ ok: true, text: 'Link copied.' }); }
    catch { setMsg({ ok: false, text: 'Copy did not work. Use the QR code or the email.' }); }
  }

  const canCharge = r.card && r.url && (r.status === 'waiting' || r.retry);
  return (
    <article className={styles.row}>
      <div className={styles.rowHead}>
        <div><strong>{r.name}</strong>{r.room ? ` · room ${r.room}` : ''}<span className={styles.ref}>{r.ref} · {r.covers} cover{r.covers === 1 ? '' : 's'} · {formatEuro(r.total)}</span></div>
        <span className={`${styles.chip} ${r.status === 'paid' ? styles.good : styles.warn}`}>{r.status === 'paid' ? 'Paid and confirmed' : r.status === 'charging' ? 'Payment being checked' : 'Waiting for payment'}</span>
      </div>
      {r.plates.length > 0 && <ul className={styles.plates}>{r.plates.map((p, i) => <li key={i}><strong>Guest {i + 1}</strong> {p}</li>)}</ul>}
      {r.error && !msg && <p className={styles.error}>Card declined: {r.error}</p>}
      {r.status !== 'paid' && !r.url && <p className={styles.hint}>Not paid before 14:00, so not booked. A payment already started is confirmed here if it completes.</p>}
      {r.url && (
        <div className={styles.pay}>
          {canCharge && (
            <div className={styles.payBox}>
              <h3>Charge the saved card</h3>
              <label className={styles.agree}><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>The guest agrees to pay {formatEuro(r.total)} now on {r.card}, with no change or refund.</span></label>
              <button type="button" className={styles.btn} disabled={!agreed || busy !== null} onClick={() => run('charge', '')}>{busy === 'charge' ? 'Charging…' : `Charge ${formatEuro(r.total)}`}</button>
            </div>
          )}
          {r.status === 'waiting' && (
            <div className={styles.payBox}>
              <h3>{r.card ? 'Or let the guest pay' : 'The guest pays online'}</h3>
              <div className={styles.qrRow}>
                <img src={r.qr!} alt="QR code of the payment page" width={132} height={132} />
                <div>
                  <p className={styles.hint}>Scan with the guest&rsquo;s phone, or send the link. Pay before 14:00.</p>
                  <div className={styles.btns}>
                    <button type="button" className={styles.btnGhost} onClick={copy}>Copy link</button>
                    {r.email && <button type="button" className={styles.btnGhost} disabled={busy !== null} onClick={() => run('email', `Link sent to ${r.email}.`)}>Email link</button>}
                    <a className={styles.btnGhost} href={r.url} target="_blank" rel="noreferrer">Pay on this device</a>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {msg && r.status !== 'paid' && <p className={msg.ok ? styles.ok : styles.error} role="status">{msg.text}</p>}
      {r.status === 'waiting' && <button type="button" className={styles.discard} disabled={busy !== null} onClick={() => { if (confirm(`Discard this unpaid booking for ${r.name}?`)) run('discard', 'Discarded.'); }}>Discard this booking</button>}
    </article>
  );
}
