// Guest reviews: read them all, choose which ones new guests see.

import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { canAct, getDashboardUser } from '@/lib/auth';
import type { Review } from '@/lib/reviews';
import { sbService } from '@/lib/supabase';
import { formatServiceDate } from '@/lib/time';
import styles from '../upcoming/upcoming.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Guest reviews · Dinner at the Peak', robots: { index: false, follow: false } };

async function moderate(form: FormData) {
  'use server';
  const user = await getDashboardUser();
  if (!user || !canAct(user, 'property_action')) throw new Error('forbidden');
  const status = String(form.get('status'));
  if (status !== 'published' && status !== 'hidden') throw new Error('unknown choice');
  // Publishes exactly the text that was read: an edit in the meantime needs a new look.
  let q = sbService().from('dinner_reviews').update({ status, moderated_by: user.email, moderated_at: new Date().toISOString() })
    .eq('id', String(form.get('id'))).eq('updated_at', String(form.get('version')));
  if (status === 'published') q = q.eq('may_publish', true);
  const { error } = await q;
  if (error) throw error;
  revalidatePath('/dashboard/reviews');
}

const CHIP = { pending: ['To check', styles.toneWarn], published: ['On the booking page', styles.toneGood], hidden: ['Not shown', styles.toneNeutral] } as const;

// One form per choice: the value must not depend on which button the browser reports.
function Hidden({ r, status }: { r: Review; status: 'published' | 'hidden' }) {
  return <><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.updated_at} /><input type="hidden" name="status" value={status} /></>;
}

export default async function ReviewsPage() {
  const user = await getDashboardUser();
  if (!user) redirect('/dashboard/login');
  const canModerate = canAct(user, 'property_action');
  const { data, error } = await sbService().from('dinner_reviews').select('*, orders(order_ref), guests(guest_name)').order('created_at', { ascending: false }).limit(500);
  if (error) console.error('[reviews] load failed', error);
  const reviews = (data ?? []) as (Review & { orders: any; guests: any })[];
  const avg = reviews.length ? reviews.reduce((a, r) => a + r.rating, 0) / reviews.length : 0;
  const button = { cursor: 'pointer', fontFamily: 'inherit', minHeight: 40 } as const;

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <p className={styles.eyebrow}>Pirate by Night · The Paradise Peak</p>
          <h1 className={styles.title}>Guest reviews</h1>
          <p className={styles.sub}>Only from paid dinners. Nothing is public until it is published here.</p>
        </div>
        <a className={styles.btnGhost} href="/dashboard/tonight">Back to tonight</a>
      </header>
      <div className={styles.tiles}>
        <div className={`${styles.tile} ${styles.tileAccent}`}><span>Average</span><strong>{reviews.length ? `${avg.toFixed(1)} / 5` : '—'}</strong></div>
        <div className={styles.tile}><span>Reviews</span><strong>{reviews.length}</strong></div>
        <div className={styles.tile}><span>To check</span><strong>{reviews.filter((r) => r.status === 'pending').length}</strong></div>
      </div>
      {error && <p className={styles.empty}>The reviews could not be loaded. Please try again later.</p>}
      {!error && reviews.length === 0 && <p className={styles.empty}>No reviews yet. Guests are invited by email the morning after a paid dinner.</p>}
      {reviews.map((r) => (
        <section key={r.id} className={styles.night}>
          <header className={styles.nightHead}>
            <div>
              <h2 className={styles.nightTitle}><span role="img" aria-label={`${r.rating} out of 5`} style={{ color: '#8A6327', letterSpacing: 2 }}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span></h2>
              <p className={styles.nightSub}>{r.guests?.guest_name ?? r.display_name ?? 'Guest'} · dinner of {formatServiceDate(r.service_date)}{r.orders?.order_ref ? ` · ${r.orders.order_ref}` : ''}</p>
            </div>
            <span className={`${styles.chip} ${CHIP[r.status][1]}`}>{CHIP[r.status][0]}</span>
          </header>
          <div className={styles.nightBody} style={{ paddingTop: 14 }}>
            <p style={{ margin: 0, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.comment || 'No comment, rating only.'}</p>
            <p className={styles.noteLine} style={{ marginTop: 10 }}>{r.may_publish ? `May be shown under the name "${r.display_name || 'Guest'}".` : 'The guest did not agree to have this shown publicly.'}</p>
            {canModerate && (
              <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                {r.may_publish && r.status !== 'published' && <form action={moderate}><Hidden r={r} status="published" /><button className={styles.btn} style={{ ...button, border: 0 }}>Publish</button></form>}
                {r.status !== 'hidden' && <form action={moderate}><Hidden r={r} status="hidden" /><button className={styles.btnGhost} style={button}>{r.status === 'published' ? 'Remove from the page' : 'Keep private'}</button></form>}
              </div>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
