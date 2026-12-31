'use client';

import { useState } from 'react';
import styles from '@/app/my/guest.module.css';

const WORDS = { en: ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'], fr: ['Décevant', 'Moyen', 'Bon', 'Très bon', 'Excellent'] };

export function ReviewForm({ token, lang, initial, existing }: { token: string; lang: 'en' | 'fr'; initial: { rating: number; comment: string; name: string; mayPublish: boolean }; existing: boolean }) {
  const t = (en: string, fr: string) => (lang === 'fr' ? fr : en);
  const [rating, setRating] = useState(initial.rating);
  const [comment, setComment] = useState(initial.comment);
  const [name, setName] = useState(initial.name);
  const [mayPublish, setMayPublish] = useState(initial.mayPublish);
  const [state, setState] = useState<'edit' | 'busy' | 'done'>('edit');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rating) { setError(t('Please choose a number of stars.', 'Merci de choisir un nombre d\u2019étoiles.')); return; }
    setState('busy'); setError(null);
    try {
      const res = await fetch('/api/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, rating, comment, displayName: name, mayPublish, language: lang }) });
      if (!res.ok) throw new Error();
      setState('done');
    } catch {
      setState('edit');
      setError(t('Your review was not saved. Please try again.', 'Votre avis n\u2019a pas été enregistré. Merci de réessayer.'));
    }
  }

  if (state === 'done') return (
    <section className={styles.body}>
      <p className={styles.lead}>{t('Thank you. Your review has been sent to the kitchen and Paradise Peak.', 'Merci. Votre avis a été transmis à la cuisine et à Paradise Peak.')}</p>
      <button type="button" className={styles.linkBtn} onClick={() => setState('edit')}>{t('Change my review', 'Modifier mon avis')}</button>
    </section>
  );

  return (
    <form onSubmit={submit} className={styles.body} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {existing && <div className={styles.notice} style={{ margin: 0 }}>{t('You already left a review. You can change it here.', 'Vous avez déjà laissé un avis. Vous pouvez le modifier ici.')}</div>}
      <fieldset className={styles.stars}>
        <legend>{t('Your rating', 'Votre note')}</legend>
        <div>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={n <= rating ? styles.starOn : styles.star}>
              <input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} aria-label={`${n}/5 ${WORDS[lang][n - 1]}`} />
              <span aria-hidden>★</span>
            </label>
          ))}
        </div>
        <p>{rating ? WORDS[lang][rating - 1] : t('Tap a star', 'Touchez une étoile')}</p>
      </fieldset>
      <label className={styles.field}>
        <span>{t('What did you like? What could be better?', 'Qu\u2019avez-vous aimé ? Que pouvons-nous améliorer ?')}</span>
        <textarea rows={5} maxLength={1500} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <label className={styles.field}>
        <span>{t('Name shown with your review', 'Nom affiché avec votre avis')}</span>
        <input maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className={styles.consent}>
        <input type="checkbox" checked={mayPublish} onChange={(e) => setMayPublish(e.target.checked)} />
        <span>{t('You may show my review, this name and the date of my dinner on the booking page. Optional.', 'Vous pouvez afficher mon avis, ce nom et la date de mon dîner sur la page de réservation. Facultatif.')}</span>
      </label>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="submit" className={styles.submit} disabled={state === 'busy'}>{state === 'busy' ? t('Sending…', 'Envoi…') : t('Send my review', 'Envoyer mon avis')}</button>
    </form>
  );
}
