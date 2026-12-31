// POST /api/pay (form): opens Stripe's page for a late booking.
import { NextResponse } from 'next/server';
import { LateError, openPaymentPage } from '@/lib/late';
import { guestOrigin, readLink } from '@/lib/links';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const token = String((await req.formData()).get('token') ?? '');
  const orderId = readLink('pay', token);
  const origin = guestOrigin(req);
  if (!orderId) return NextResponse.redirect(`${origin}/expired`, 303);
  try {
    return NextResponse.redirect(await openPaymentPage(orderId, origin), 303);
  } catch (err) {
    if (!(err instanceof LateError)) console.error('[pay] payment page failed', err);
    // The page itself shows the current state (paid, closed) or asks to try again.
    return NextResponse.redirect(`${origin}/pay/${token}?error=1`, 303);
  }
}
