// Review link of one paid dinner.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readLink } from '@/lib/links';
import { canReview, firstName, loadReviewTarget } from '@/lib/reviews';
import { formatServiceDate } from '@/lib/time';
import { ReviewForm } from './ReviewForm';
import styles from '@/app/my/guest.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Dinner at the Peak · Review', robots: { index: false, follow: false }, referrer: 'no-referrer' };

interface Props { params: Promise<{ token: string }>; searchParams: Promise<{ lang?: string }> }

export default async function ReviewPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { lang: l } = await searchParams;
  const orderId = readLink('review', token);
  const target = orderId ? await loadReviewTarget(orderId) : null;
  if (!target) redirect('/expired');
  const { order, guest, review } = target;
  const lang = l === 'fr' || l === 'en' ? l : guest?.language === 'fr' ? 'fr' : 'en';
  const fr = lang === 'fr';

  return (
    <main className={styles.frame}>
      <nav className={styles.langSwitch} aria-label={fr ? 'Langue' : 'Language'}>
        <a className={styles.pill} href="?lang=en">English</a><a className={styles.pill} href="?lang=fr">Français</a>
      </nav>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Pirate by Night · {formatServiceDate(order.service_date, lang)}</p>
        <h1 className={styles.title}>{fr ? 'Comment était votre dîner ?' : 'How was your dinner?'}</h1>
      </header>
      {canReview(order) ? (
        <ReviewForm token={token} lang={lang} existing={Boolean(review)} initial={{ rating: review?.rating ?? 0, comment: review?.comment ?? '', name: review?.display_name ?? firstName(guest?.guest_name), mayPublish: review?.may_publish ?? false }} />
      ) : (
        <p className={styles.lead}>{fr ? 'Vous pourrez laisser un avis ici après votre dîner.' : 'You can leave a review here after your dinner.'}</p>
      )}
    </main>
  );
}
