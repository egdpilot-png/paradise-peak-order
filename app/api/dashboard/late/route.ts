// POST /api/dashboard/late: same-day bookings after the 10:00 cut-off.
// Office and Paradise Peak management only. Rules live in lib/late.ts.

import { NextResponse } from 'next/server';
import { canAct, getDashboardUser } from '@/lib/auth';
import { sendPaymentLinkEmail } from '@/lib/email';
import { LateError, chargeLateOrder, discardLateOrder, loadLateOrder, saveLateOrder } from '@/lib/late';
import { guestOrigin, payUrl } from '@/lib/links';
import { isLateBookingOpen } from '@/lib/time';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: Request) {
  const user = await getDashboardUser();
  if (!user || !canAct(user, 'property_action')) return NextResponse.json({ error: 'You do not have access to this.' }, { status: 403 });
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const orderId = String(body?.orderId ?? '');

  try {
    switch (body?.action) {
      case 'save': {
        const { order } = await saveLateOrder({
          guest: body.guest, menuId: String(body.menuId ?? ''), coverCount: Number(body.coverCount), notes: body.notes, choices: body.choices,
        }, user.email);
        return NextResponse.json({ ok: true, orderId: order.id, total: order.total_cents });
      }
      case 'charge': {
        if (body.agreed !== true) throw new LateError('Confirm that the guest agreed to this payment.', 400);
        return NextResponse.json({ ok: true, ...(await chargeLateOrder(orderId)) });
      }
      case 'email': {
        const found = await loadLateOrder(orderId);
        if (!found || found.order.status !== 'draft') throw new LateError('This booking is no longer waiting for payment.');
        if (!isLateBookingOpen(found.order.service_date)) throw new LateError('Payments for tonight closed at 14:00.');
        const sent = await sendPaymentLinkEmail(found.order, found.guest, payUrl(orderId, found.order.service_date, guestOrigin(req)));
        if (!sent) throw new LateError('The email could not be sent. Show the QR code or copy the link instead.');
        return NextResponse.json({ ok: true });
      }
      case 'discard':
        await discardLateOrder(orderId);
        return NextResponse.json({ ok: true });
      default:
        return NextResponse.json({ error: 'unknown action' }, { status: 400 });
    }
  } catch (err: any) {
    if (err instanceof LateError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[late]', body?.action, err);
    return NextResponse.json({ error: 'Something went wrong. Reload the page and check the list before trying again.' }, { status: 500 });
  }
}
