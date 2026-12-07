import Link from 'next/link';
import { LogOut, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { requireSession } from '@/lib/session';
import { signOut } from '../login/actions';

// Every screen here is one user's financial data: rendered per request, never prerendered or cached.
export const instant = false;

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const { supabase, t } = await requireSession();
  const [{ count: openQuestions }, { count: heldFiles }] = await Promise.all([
    supabase.from('review_items').select('*', { count: 'exact', head: true }).eq('state', 'open'),
    supabase.from('imports').select('*', { count: 'exact', head: true }).eq('status', 'needs_review'),
  ]);
  const toReview = (openQuestions ?? 0) + (heldFiles ?? 0);
  const nav = [
    { href: '/dashboard', label: t('navDashboard'), badge: 0 },
    { href: '/patterns', label: t('navPatterns'), badge: 0 },
    { href: '/accounts', label: t('navAccounts'), badge: 0 },
    { href: '/transactions', label: t('navTransactions'), badge: 0 },
    { href: '/add', label: t('navAdd'), badge: 0 },
    { href: '/cash', label: t('navCash'), badge: 0 },
    { href: '/import', label: t('navImport'), badge: 0 },
    { href: '/review', label: t('navReview'), badge: toReview ?? 0 },
    { href: '/settings', label: t('navSettings'), badge: 0 },
  ] as const;

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-6 px-4">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
            <Wallet className="size-5" aria-hidden />
            {t('appName')}
          </Link>
          <nav className="flex flex-1 items-center gap-4 overflow-x-auto text-sm">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground">
                {n.label}
                {n.badge > 0 && (
                  <span className="rounded-full bg-primary px-1.5 text-[0.7rem] font-medium tabular-nums text-primary-foreground">{n.badge}</span>
                )}
              </Link>
            ))}
          </nav>
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="sm">
              <LogOut aria-hidden />
              <span className="hidden sm:inline">{t('signOut')}</span>
            </Button>
          </form>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
    </div>
  );
}
