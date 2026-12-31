// Upcoming bookings view (server-rendered, read-only). One card per night:
// who has booked, and which registered guests staying that night have not.

import type { Upcoming, UpcomingGuest, UpcomingNight } from '@/lib/upcoming';
import { addDays, formatServiceDate, shortDate } from '@/lib/time';
import styles from './upcoming.module.css';

const eur = (c: number) => new Intl.NumberFormat('en-IE', {
  style: 'currency', currency: 'EUR', minimumFractionDigits: c % 100 === 0 ? 0 : 2,
}).format(c / 100);

const PAY_LABEL: Record<string, string> = {
  none: 'No card',
  card_on_file: 'Card saved',
  charging: 'Charging',
  charged: 'Paid',
  failed: 'Payment declined',
  refunded: 'Refunded',
  waived: 'Waived',
};
const PAY_TONE: Record<string, string> = {
  none: styles.toneWarn,
  card_on_file: styles.toneNeutral,
  charging: styles.toneNeutral,
  charged: styles.toneGood,
  failed: styles.toneCrit,
  refunded: styles.toneNeutral,
  waived: styles.toneNeutral,
};

const prettyFlag = (f: string) => f.replace(/_/g, ' ');

function nightLabel(n: UpcomingNight): string {
  if (n.kind === 'closed') return 'Closed';
  if (n.isPizzaNight) return 'Pizza night';
  return n.kind === 'buffet' ? 'Buffet' : 'Plated';
}

function formatChip(n: UpcomingNight): { text: string; tone: string } | null {
  if (n.kind === 'closed') return null;
  if (!n.bookingOpen && n.covers === 0) return { text: 'No dinner booked', tone: styles.toneNeutral };
  if (!n.menuPublished) return { text: 'Menu not published', tone: styles.toneWarn };
  if (n.isPizzaNight) return { text: 'Delivered from Sandy\u2019s Orange', tone: styles.toneNeutral };
  if (n.format === 'onsite') return { text: 'Served on site', tone: styles.toneGood };
  if (n.format === 'delivered') return { text: n.covers < n.minCovers ? `Delivered · under ${n.minCovers} covers` : 'Delivered', tone: styles.toneWarn };
  if (n.covers >= n.minCovers) return { text: `On site · ${n.minCovers}-cover minimum reached`, tone: styles.toneGood };
  if (n.covers === 0) return { text: `Needs ${n.minCovers} covers to serve on site`, tone: styles.toneNeutral };
  const short = n.minCovers - n.covers;
  return { text: `${short} more cover${short === 1 ? '' : 's'} needed to serve on site`, tone: styles.toneWarn };
}

/** Opens the sender's own mail app with an editable reminder; nothing is sent by the site. */
function reminderHref(g: UpcomingGuest, date: string): string | null {
  if (!g.email) return null;
  const fr = g.language === 'fr';
  const day = formatServiceDate(date, fr ? 'fr' : 'en').replace(/ \d{4}$/, '');
  const name = g.guest_name ? ` ${g.guest_name}` : '';
  const subject = fr ? `Dîner à The Paradise Peak · ${day}` : `Dinner at The Paradise Peak · ${day}`;
  const lines = fr
    ? (g.reason === 'awaiting_card'
      ? [`Bonjour${name},`, '', `Votre demande pour le dîner du ${day} est bien notée, mais la réservation n'est pas encore confirmée : il reste à enregistrer votre carte en utilisant votre lien personnel (reçu par e-mail lors de votre inscription).`, '', 'Les réservations ferment à 10 h (heure locale) le jour du dîner.', '', 'Bien cordialement,', 'The Paradise Peak']
      : [`Bonjour${name},`, '', `Un petit rappel : le dîner est proposé à The Paradise Peak le ${day} et nous n'avons pas encore votre réservation.`, '', 'Pour réserver, utilisez votre lien personnel (reçu par e-mail lors de votre inscription) ou scannez le QR code du dîner sur la propriété. Les réservations ferment à 10 h (heure locale) le jour du dîner.', '', 'Bien cordialement,', 'The Paradise Peak'])
    : (g.reason === 'awaiting_card'
      ? [`Hello${name},`, '', `Your dinner request for ${day} is noted, but the booking is not confirmed yet: please save your card using your personal dinner link (in the email you received when you registered).`, '', 'Bookings close at 10:00 local time on the day of the dinner.', '', 'Kind regards,', 'The Paradise Peak']
      : [`Hello${name},`, '', `A quick reminder that dinner is available at The Paradise Peak on ${day}, and we do not have your booking yet.`, '', 'To book, use your personal dinner link (in the email you received when you registered) or scan the dinner QR code at the property. Bookings close at 10:00 local time on the day of the dinner.', '', 'Kind regards,', 'The Paradise Peak']);
  const to = encodeURIComponent(g.email).replace(/%40/g, '@');
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\r\n'))}`;
}

function NightCard({ n, today, showContacts }: { n: UpcomingNight; today: string; showContacts: boolean }) {
  const chip = formatChip(n);
  const when = n.date === today ? 'Tonight' : n.date === addDays(today, 1) ? 'Tomorrow' : null;
  const closed = n.kind === 'closed';
  const remindTitle = n.bookingOpen ? 'Not booked yet' : 'Did not book';

  return (
    <section className={`${styles.night} ${closed ? styles.nightClosed : ''}`} aria-labelledby={`night-${n.date}`}>
      <header className={styles.nightHead}>
        <div>
          <h2 className={styles.nightTitle} id={`night-${n.date}`}>
            {when && <span className={styles.when}>{when}</span>}
            {formatServiceDate(n.date).replace(/ \d{4}$/, '')}
          </h2>
          <p className={styles.nightSub}>
            {nightLabel(n)}
            {!closed && !n.bookingOpen ? ' · booking closed' : ''}
          </p>
        </div>
        {!closed && (
          <div className={styles.nightFigures}>
            {chip && <span className={`${styles.chip} ${chip.tone}`}>{chip.text}</span>}
            <span className={styles.figure}><strong>{n.covers}</strong> cover{n.covers === 1 ? '' : 's'}</span>
            <span className={styles.figure}><strong>{eur(n.sales_cents)}</strong></span>
            <a className={styles.link} href={`/dashboard/tonight?date=${n.date}`} aria-label={`Open ${formatServiceDate(n.date).replace(/ \d{4}$/, '')}`}>Open this night</a>
          </div>
        )}
      </header>

      {closed ? null : (
        <div className={styles.nightBody}>
          <h3 className={styles.listTitle}>Booked <span className={styles.count}>{n.bookings.length}</span></h3>
          {n.bookings.length === 0 ? (
            <p className={styles.empty}>{n.bookingOpen ? 'No bookings yet.' : 'No bookings.'}</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Guest</th><th>Room</th><th className={styles.num}>Covers</th><th>Order</th>
                  <th className={styles.num}>Total</th><th>Payment</th><th>Diet and allergies</th>
                </tr>
              </thead>
              <tbody>
                {n.bookings.map((b) => (
                  <tr key={b.order_id}>
                    <td data-label="Guest">
                      <span className={styles.guest}>{b.guest_name ?? 'Guest not linked'}</span>
                      {b.order_ref && <span className={styles.ref}>{b.order_ref}</span>}
                    </td>
                    <td data-label="Room">{b.room ?? '—'}</td>
                    <td data-label="Covers" className={styles.num}>{b.covers}</td>
                    <td data-label="Order">
                      {b.chefs_choice ? 'Chef\u2019s choice'
                        : b.dishes.length === 0 ? (n.kind === 'buffet' ? 'Buffet' : '—')
                        : b.plates.length > 0 ? b.plates.map((p) => <span key={p} className={styles.dish}>{p}</span>)
                        : b.dishes.map((d, i) => (
                          <span key={`${i}-${d.name}`} className={styles.dish}>
                            {d.qty} × {d.name}{d.notes.length ? ` (${d.notes.join(' / ')})` : ''}
                          </span>
                        ))}
                      {b.notes && <span className={styles.noteLine}>Note: {b.notes}</span>}
                    </td>
                    <td data-label="Total" className={styles.num}>{eur(b.total_cents)}</td>
                    <td data-label="Payment">
                      <span className={`${styles.chip} ${PAY_TONE[b.payment_status ?? 'none'] ?? styles.toneNeutral}`}>
                        {PAY_LABEL[b.payment_status ?? 'none'] ?? b.payment_status}
                      </span>
                    </td>
                    <td data-label="Diet and allergies">
                      {b.dietary_flags.length === 0 && !b.allergy_notes ? '—' : (
                        <>
                          {b.dietary_flags.map(prettyFlag).join(', ')}
                          {b.allergy_notes && <span className={styles.noteLine}>{b.allergy_notes}</span>}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3 className={styles.listTitle}>{remindTitle} <span className={styles.count}>{n.toRemind.length}</span></h3>
          {n.toRemind.length === 0 ? (
            <p className={styles.empty}>
              {n.bookings.length + n.notDining.length > 0
                ? 'Every registered guest staying this night has answered.'
                : n.bookingOpen ? 'No registered guest is staying this night yet.' : 'No registered guest was staying this night.'}
            </p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Guest</th><th>Room</th><th className={styles.num}>Party</th><th>Stay</th><th>Status</th>
                  {showContacts && <><th>Email</th><th>Phone</th></>}
                </tr>
              </thead>
              <tbody>
                {n.toRemind.map((g) => {
                  const href = n.bookingOpen && n.menuPublished ? reminderHref(g, n.date) : null;
                  return (
                    <tr key={g.guest_id}>
                      <td data-label="Guest"><span className={styles.guest}>{g.guest_name ?? 'Name not given'}</span></td>
                      <td data-label="Room">{g.room ?? '—'}</td>
                      <td data-label="Party" className={styles.num}>{g.party_size}</td>
                      <td data-label="Stay">{shortDate(g.check_in)} to {shortDate(g.check_out)}</td>
                      <td data-label="Status">
                        <span className={`${styles.chip} ${g.reason === 'awaiting_card' ? styles.toneWarn : styles.toneNeutral}`}>
                          {g.reason === 'awaiting_card' ? 'Awaiting card' : 'Not booked'}
                        </span>
                      </td>
                      {showContacts && (
                        <>
                          <td data-label="Email">
                            {g.email ? (
                              <>
                                <span className={styles.contact}>{g.email}</span>
                                {href && <a className={styles.remind} href={href} aria-label={`Write reminder to ${g.guest_name ?? g.email}`}>Write reminder</a>}
                              </>
                            ) : '—'}
                          </td>
                          <td data-label="Phone">
                            {g.phone ? <a className={styles.contact} href={`tel:${g.phone.replace(/[^+\d]/g, '')}`}>{g.phone}</a> : '—'}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {n.notDining.length > 0 && (
            <p className={styles.notDining}>
              <strong>Not dining:</strong>{' '}
              {n.notDining.map((g) => (g.guest_name ?? 'Guest') + (g.room ? ` (room ${g.room})` : '')).join(', ')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function UpcomingView({ data, today, basePath }: { data: Upcoming; today: string; basePath: string }) {
  const count = data.nights.length;
  const isCurrent = data.from === today;
  const tomorrow = data.nights.find((n) => n.date === addDays(today, 1) && n.kind !== 'closed');

  return (
    <main className={styles.page}>
      <header className={styles.head}>
        <div>
          <p className={styles.eyebrow}>Pirate at Night · The Paradise Peak</p>
          <h1 className={styles.title}>Upcoming bookings</h1>
          <p className={styles.sub}>
            {isCurrent ? `Next ${count} nights` : `${count} nights`} · {shortDate(data.from)} to {shortDate(data.to)}
          </p>
        </div>
        <nav className={styles.actions} aria-label="Period">
          <a className={styles.btnGhost} href={`${basePath}?from=${addDays(data.from, -count)}`}>Earlier</a>
          {!isCurrent && <a className={styles.btnGhost} href={basePath}>From today</a>}
          <a className={styles.btnGhost} href={`${basePath}?from=${addDays(data.from, count)}`}>Later</a>
          <a className={styles.btn} href="/dashboard/tonight">Back to tonight</a>
        </nav>
      </header>

      <section className={styles.tiles} aria-label="Summary">
        <div className={styles.tile}><span>Bookings</span><strong>{data.totals.bookings}</strong></div>
        <div className={styles.tile}><span>Covers booked</span><strong>{data.totals.covers}</strong></div>
        <div className={styles.tile}><span>Booked value</span><strong>{eur(data.totals.sales_cents)}</strong></div>
        <div className={`${styles.tile} ${styles.tileAccent}`}>
          {tomorrow ? (
            <><span>Not booked for tomorrow</span><strong>{tomorrow.toRemind.length}</strong></>
          ) : (
            <><span>Nights with bookings</span><strong>{data.totals.nightsWithBookings}</strong></>
          )}
        </div>
      </section>

      {data.nights.map((n) => (
        <NightCard key={n.date} n={n} today={today} showContacts={data.showContacts} />
      ))}

      <p className={styles.footNote}>
        Guests appear here once they have registered through the dinner QR code or link; a guest of the property who has not
        registered yet is not listed. Bookings can be made or changed until 10:00 on the day of the dinner.
        {data.showContacts
          ? ' “Write reminder” opens your own email with a message you can edit; the site sends nothing by itself.'
          : ' Guest contact details are shown to the office and the property only.'}
      </p>
    </main>
  );
}
