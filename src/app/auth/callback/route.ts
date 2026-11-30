import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';

/** The reset email's link arrives here with a one-time code; it becomes a session, then /reset-password. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get('code');
  const next = url.searchParams.get('next') ?? '/accounts';
  // Only same-site paths, never an absolute URL from the query string.
  const target = next.startsWith('/') && !next.startsWith('//') ? next : '/accounts';

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(target, url.origin));
  }
  return NextResponse.redirect(new URL('/login/forgot?error=link', url.origin));
}
