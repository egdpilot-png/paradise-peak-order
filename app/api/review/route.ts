// POST /api/review: a guest rates one paid dinner through their review link.
import { NextResponse } from 'next/server';
import { readLink } from '@/lib/links';
import { saveReview } from '@/lib/reviews';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }
  const orderId = readLink('review', String(body?.token ?? ''));
  if (!orderId) return NextResponse.json({ error: 'invalid link' }, { status: 401 });
  try {
    const r = await saveReview(orderId, body);
    if (r === 'ok') return NextResponse.json({ ok: true });
    return NextResponse.json({ error: r }, { status: r === 'invalid' ? 400 : 409 });
  } catch (err) {
    console.error('[review] save failed', err);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}
