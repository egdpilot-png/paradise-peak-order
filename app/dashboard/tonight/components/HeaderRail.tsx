'use client';

import type { TonightSummary } from '@/lib/dashboard';
import styles from '../dashboard.module.css';

const WINDOW_LABEL: Record<TonightSummary['windowState'], string> = {
  not_yet_open: 'Menu open for booking · closes at 10:00 on the day',
  open: 'Ordering open · closes at 10:00',
  late: 'Late bookings by the property until 14:00',
  past_hard_lock: 'Hard-locked · chef\'s choice for missing',
  past_service: 'Service complete',
};

const WINDOW_TONE: Record<TonightSummary['windowState'], string> = {
  not_yet_open: styles.tonePending,
  open: styles.toneGood,
  late: styles.toneWarn,
  past_hard_lock: styles.toneCrit,
  past_service: styles.toneMuted,
};

/** A night further ahead is open for booking as soon as its menu is published. */
function windowLabel(summary: TonightSummary): string {
  if (summary.windowState === 'not_yet_open' && !summary.menu) return 'Menu not yet published';
  return WINDOW_LABEL[summary.windowState];
}

function serviceLabel(s: string | null): string {
  if (!s) return 'No menu published';
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function formatLongDate(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z');
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

export function HeaderRail({
  summary,
  userName,
  lastPing,
  kiosk = false,
  canProperty = false,
}: {
  summary: TonightSummary;
  userName: string;
  lastPing: Date | null;
  kiosk?: boolean;
  /** Office and property management: may add late bookings. */
  canProperty?: boolean;
}) {
  return (
    <header className={styles.headerRail}>
      <div className={styles.headerLeft}>
        <p className={styles.eyebrow}>Pirate at Night · The Paradise Peak</p>
        <h1 className={styles.headerTitle}>{formatLongDate(summary.serviceDate)}</h1>
        <p className={styles.headerSubtitle}>
          {serviceLabel(summary.serviceType)}
          {summary.menu ? ` · ${summary.menu.title}` : ''}
        </p>
        {!kiosk && <nav style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem 0.75rem', marginTop: '0.5rem', fontSize: '0.85rem' }}>
          <a href="/dashboard/upcoming" style={{ color: '#E2C285', textDecoration: 'none', fontWeight: 600 }}>Upcoming bookings</a>
          {canProperty && <><span style={{ color: '#D4C8AF' }}>·</span>
          <a href="/dashboard/late" style={{ color: '#E2C285', textDecoration: 'none', fontWeight: 600 }}>Late booking</a></>}
          <span style={{ color: '#D4C8AF' }}>·</span>
          <a href="/dashboard/reviews" style={{ color: '#E2C285', textDecoration: 'none', fontWeight: 600 }}>Guest reviews</a>
          <span style={{ color: '#D4C8AF' }}>·</span>
          <a href="/dashboard/publish" style={{ color: '#E2C285', textDecoration: 'none' }}>Publish menu</a>
          <span style={{ color: '#D4C8AF' }}>·</span>
          <a href="/dashboard/qr" style={{ color: '#E2C285', textDecoration: 'none' }}>Issue guest QR</a>
          <span style={{ color: '#D4C8AF' }}>·</span>
          <a href="/dashboard/statement" style={{ color: '#E2C285', textDecoration: 'none' }}>Monthly statement</a>
        </nav>}
      </div>
      <div className={styles.headerRight}>
        <span className={`${styles.chip} ${summary.windowState === 'not_yet_open' && summary.menu ? styles.toneGood : WINDOW_TONE[summary.windowState]}`}>
          {windowLabel(summary)}
        </span>
        <div className={styles.liveDot} aria-hidden />
        <span className={styles.liveText}>
          Live · {lastPing ? `updated ${timeAgo(lastPing)}` : 'awaiting first order'}
        </span>
        {!kiosk && (
        <a
          href="/dashboard/logout"
          style={{
            marginLeft: '0.75rem',
            fontSize: '0.8rem',
            color: '#8B3A2E',
            textDecoration: 'none',
          }}
        >
          Sign out
        </a>
        )}
      </div>
    </header>
  );
}

function timeAgo(d: Date): string {
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
