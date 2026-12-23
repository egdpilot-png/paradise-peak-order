// Refreshes the Supabase Auth session cookie on every dashboard/API request
// and gates access to signed-in users. `getDashboardUser()` still performs
// the actual `dashboard_users` membership check inside each page/route — this
// middleware only handles "is there a session at all".

import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

type CookieToSet = { name: string; value: string; options: CookieOptions };

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

// The same app answers on two addresses. Sign-in links can only return to the
// back-office address registered with the sign-in service, so back-office pages
// opened on the guest address are sent to the back-office address.
const GUEST_HOST = 'menu.piratebynight.com';
const BACK_OFFICE_HOST = 'paradisepeak.piratebynight.com';

export async function middleware(request: NextRequest) {
  const host = (request.headers.get('host') ?? '').toLowerCase().split(':')[0];
  if (host === GUEST_HOST && request.nextUrl.pathname.startsWith('/dashboard')) {
    const target = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, `https://${BACK_OFFICE_HOST}`);
    return NextResponse.redirect(target, 307);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet: CookieToSet[]) => {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const { data: { user } } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith('/api/dashboard');
  const isAuthRoute =
    pathname === '/dashboard/login' || pathname === '/dashboard/logout';

  if (!user && !isAuthRoute) {
    if (isApi) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const loginUrl = new URL('/dashboard/login', request.url);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/api/dashboard/:path*',
  ],
};
