// Payment link for a same-day booking: what was ordered, the conditions, and
// the button to Stripe's page. Opened from a QR code, an email or a message.

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { confirmPaymentPage, loadLateOrder, platesOf } from '@/lib/late';
import { readLink } from '@/lib/links';
import { groupPlates, plateLine } from '@/lib/plates';
import { loadMenuForDate } from '@/lib/supabase';
import { formatEuro, formatServiceDate, isLateBookingOpen } from '@/lib/time';
import styles from '@/app/my/guest.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Dinner at the Peak · Payment', robots: { index: false, follow: false }, referrer: 'no-referrer' };

interface Props { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string; checking?: string; lang?: string }> }

export default async function PayPage({ params, searchParams }: Props) {
  const { token } = await params;
  const sp = await searchParams;
  const orderId = readLink('pay', token);
  let found = orderId ? await loadLateOrder(orderId) : null;
  if (!found) redirect('/expired');

  // A guest who paid but lost the way back still sees the right state here.
  if (found.order.status === 'draft' && found.order.stripe_checkout_session_id) {
    try { if (await confirmPaymentPage(found.order.id, found.order.stripe_checkout_session_id)) found = (await loadLateOrder(orderId!)) ?? found; }
    catch (err) { console.error('[pay] state check failed', err); }
  }
  const { order, guest } = found;
  const lang = sp.lang === 'fr' || sp.lang === 'en' ? sp.lang : guest.language === 'fr' ? 'fr' : 'en';
  const t = (en: string, fr: string) => (lang === 'fr' ? fr : en);
  const [rows, menu] = await Promise.all([platesOf(order.id), loadMenuForDate(order.service_date)]);
  const plates = groupPlates(rows.map((r) => ({ ...r, menu_items: { name: (lang === 'fr' && r.menu_items?.name_fr) || r.menu_items?.name } })));

  const paid = order.payment_status === 'charged';
  const inProgress = order.payment_status === 'charging';
  const open = order.status === 'draft' && !inProgress && isLateBookingOpen(order.service_date);
  const title = paid ? t('You are booked', 'C\u2019est réservé')
    : inProgress ? t('Payment in progress', 'Paiement en cours')
    : open ? t('Your dinner tonight', 'Votre dîner de ce soir')
    : t('This payment link is closed', 'Ce lien de paiement est fermé');

  return (
    <main className={styles.frame}>
      <nav className={styles.langSwitch} aria-label={t('Language', 'Langue')}>
        <a className={styles.pill} href="?lang=en">English</a><a className={styles.pill} href="?lang=fr">Français</a>
      </nav>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Pirate by Night · {formatServiceDate(order.service_date, lang)}</p>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.meta}>{order.order_ref} · {order.cover_count} {order.cover_count === 1 ? t('cover', 'couvert') : t('covers', 'couverts')} · {t('from 19:00', 'à partir de 19 h')}</p>
      </header>

      {sp.error && open && <div className={styles.notice} role="alert">{t('The payment page could not be opened. Nothing was charged. Please try again.', 'La page de paiement n\u2019a pas pu s\u2019ouvrir. Rien n\u2019a été débité. Merci de réessayer.')}</div>}
      {sp.checking && !paid && <div className={styles.notice} role="alert">{t('We are still checking your payment. Please reload this page in a minute and do not pay twice.', 'Nous vérifions votre paiement. Rechargez cette page dans une minute et ne payez pas deux fois.')}</div>}

      {paid || inProgress || open ? (
        <section className={styles.body}>
          {paid && <p className={styles.lead}>{t('Your dinner is confirmed and paid. This booking is final.', 'Votre dîner est confirmé et payé. Cette réservation est définitive.')}{guest.email ? t(` A receipt is sent to ${guest.email}.`, ` Un reçu est envoyé à ${guest.email}.`) : ''}</p>}
          {inProgress && <p className={styles.lead}>{t('Please reload this page in a minute.', 'Rechargez cette page dans une minute.')}</p>}
          <p className={styles.cardTitle}>{menu ? (lang === 'fr' && menu.title_fr) || menu.title : t('Dinner', 'Dîner')}</p>
          {plates.length > 0 ? (
            <ul className={styles.seatSummary}>
              {plates.map((p) => <li key={p.seat}><span><strong>{t('Guest', 'Convive')} {p.seat}</strong> · {plateLine(p)}</span></li>)}
            </ul>
          ) : <p>{t('Buffet, all included except drinks.', 'Buffet, tout compris sauf boissons.')}</p>}
          {order.notes && <p>{t('Note:', 'Note :')} {order.notes}</p>}
          <div className={styles.totalRow}>
            <span>{paid ? t('Paid', 'Payé') : t('To pay now', 'À payer maintenant')}</span>
            <span className={styles.price}>{formatEuro(order.total_cents ?? 0, lang)}</span>
          </div>
          {open && (
            <form action="/api/pay" method="post">
              <input type="hidden" name="token" value={token} />
              <label className={styles.consent} style={{ margin: '18px 0' }}>
                <input type="checkbox" required />
                <span>
                  {t('I am an adult, my choices are correct and I accept the ', 'Je suis majeur(e), mes choix sont exacts et j\u2019accepte les ')}
                  <a href={`/terms?lang=${lang}`} target="_blank" rel="noreferrer">{t('dinner service conditions', 'conditions du service de dîner')}</a>
                  {t(': this same-day booking is charged now and cannot be changed or refunded.', ' : cette réservation du jour même est débitée maintenant et ne peut être ni modifiée ni remboursée.')}
                </span>
              </label>
              <button type="submit" className={styles.submit}>{t(`Pay ${formatEuro(order.total_cents ?? 0, lang)}`, `Payer ${formatEuro(order.total_cents ?? 0, lang)}`)}</button>
              <p className={styles.finePrint} style={{ marginTop: 12 }}>{t('Payment is taken on Stripe\u2019s secure page. Please pay before 14:00: nothing is booked until it is paid.', 'Le paiement se fait sur la page sécurisée de Stripe. Merci de payer avant 14 h : rien n\u2019est réservé sans paiement.')}</p>
            </form>
          )}
        </section>
      ) : (
        <section className={styles.body}>
          <p className={styles.lead}>{t('This dinner was not booked. Please ask Paradise Peak management if you still need help.', 'Ce dîner n\u2019a pas été réservé. Adressez-vous à la direction de Paradise Peak si vous avez besoin d\u2019aide.')}</p>
        </section>
      )}
    </main>
  );
}
