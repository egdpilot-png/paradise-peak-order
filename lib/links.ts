// Single-purpose signed links: a review link can only be used to review one
// dinner, a payment link only to pay one order. Neither opens a stay page,
// and a stay link cannot be used in their place.

import { createHmac, timingSafeEqual } from 'node:crypto';

export type LinkPurpose = 'review' | 'pay';

function mac(purpose: LinkPurpose, body: string): string {
  const secret = process.env.QR_TOKEN_SECRET;
  if (!secret) throw new Error('QR_TOKEN_SECRET is not set');
  return createHmac('sha256', secret).update(`link:${purpose}:${body}`).digest('base64url');
}

export function signLink(purpose: LinkPurpose, orderId: string, expiresAt: Date): string {
  const body = Buffer.from(JSON.stringify([orderId, Math.floor(expiresAt.getTime() / 1000)])).toString('base64url');
  return `${body}.${mac(purpose, body)}`;
}

/** The order id, or null when the link is altered, expired or for something else. */
export function readLink(purpose: LinkPurpose, token: string): string | null {
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const a = Buffer.from(mac(purpose, body));
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const [id, exp] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return typeof id === 'string' && typeof exp === 'number' && exp * 1000 > Date.now() ? id : null;
  } catch { return null; }
}

const base = () => process.env.NEXT_PUBLIC_APP_URL || 'https://menu.piratebynight.com';

/** Review link: open for 60 days after the dinner. */
export function reviewUrl(orderId: string, serviceDate: string): string {
  const exp = new Date(Date.parse(`${serviceDate}T12:00:00Z`) + 60 * 86400_000);
  return `${base()}/review/${signLink('review', orderId, exp)}`;
}

/** Payment link: readable for two days so the guest can come back to the confirmation. */
export function payUrl(orderId: string, serviceDate: string, origin?: string): string {
  const exp = new Date(Date.parse(`${serviceDate}T12:00:00Z`) + 2 * 86400_000);
  return `${origin ?? base()}/pay/${signLink('pay', orderId, exp)}`;
}

/** Guest-facing address for links made in the back office (which has its own address). */
export function guestOrigin(req: { headers: Headers }): string {
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').toLowerCase();
  if (!host || host.startsWith('paradisepeak.')) return base();
  const proto = req.headers.get('x-forwarded-proto') ?? (/^(localhost|127\.)/.test(host) ? 'http' : 'https');
  return `${proto.split(',')[0]}://${host}`;
}
