// Return address after Stripe's payment page.
import { NextResponse } from 'next/server';
import { confirmPaymentPage } from '@/lib/late';
import { guestOrigin, readLink } from '@/lib/links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const origin = guestOrigin(req);
  const orderId = readLink('pay', token);
  if (!orderId) return NextResponse.redirect(`${origin}/expired`, 303);
  const session = new URL(req.url).searchParams.get('session_id');
  let ok = false;
  try { ok = Boolean(session) && await confirmPaymentPage(orderId, session!); } catch (err) { console.error('[pay] confirmation failed', err); }
  return NextResponse.redirect(`${origin}/pay/${token}${ok ? '' : '?checking=1'}`, 303);
}
