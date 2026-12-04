import { NextResponse } from 'next/server';

const HTTP_HEADERS = { 'Cache-Control': 'no-store' };
const AUTH_TIMEOUT_MS = 8_000;

function unavailable() {
  return NextResponse.json(
    { error: 'Layanan login Google sedang tidak merespons. Silakan coba lagi sebentar.' },
    { status: 503, headers: HTTP_HEADERS },
  );
}

export async function POST(request: Request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return unavailable();

  try {
    const requestUrl = new URL(request.url);
    const origin = request.headers.get('origin');
    const callbackOrigin = origin && URL.canParse(origin) ? new URL(origin) : requestUrl;
    // Next.js can normalize the request URL's host, e.g. from 127.0.0.1 to localhost.
    const sameHost = callbackOrigin.origin === requestUrl.origin || callbackOrigin.host === request.headers.get('host');
    const httpOrigin = callbackOrigin.protocol === 'https:' || callbackOrigin.protocol === 'http:';
    if (origin && (!sameHost || !httpOrigin || origin !== callbackOrigin.origin)) {
      return NextResponse.json({ error: 'Origin tidak valid.' }, { status: 403, headers: HTTP_HEADERS });
    }

    // Resolve the first OAuth redirect before sending the buyer away. Keep the
    // callback URL identical to the entry in Supabase's redirect allowlist.
    const authorizeUrl = new URL('/auth/v1/authorize', supabaseUrl);
    authorizeUrl.searchParams.set('provider', 'google');
    authorizeUrl.searchParams.set('redirect_to', new URL('/buyer/login', callbackOrigin.origin).href);

    const upstream = await fetch(authorizeUrl, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(AUTH_TIMEOUT_MS)]),
    });
    const location = upstream.headers.get('location');
    void upstream.body?.cancel().catch(() => {});
    if (upstream.status !== 302 || !location) {
      console.warn('Buyer Google OAuth authorize failed', { status: upstream.status });
      return unavailable();
    }

    const googleUrl = new URL(location);
    if (googleUrl.origin !== 'https://accounts.google.com' || googleUrl.username || googleUrl.password) {
      return unavailable();
    }

    return NextResponse.json({ url: googleUrl.href }, { headers: HTTP_HEADERS });
  } catch (error) {
    console.warn('Buyer Google OAuth authorize unavailable', { reason: error instanceof Error ? error.name : 'unknown' });
    return unavailable();
  }
}
