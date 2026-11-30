import Link from 'next/link';
import { LogOut, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { requireSession } from '@/lib/session';
import { signOut } from '../login/actions';

// Every screen here is one user's financial data: rendered per request, never prerendered or cached.
export const instant = false;

export default async function AppLayout({ children }: LayoutProps<'/'>) {
  const { t } = await requireSession();
  const nav = [
    { href: '/accounts', label: t('navAccounts') },
    { href: '/import', label: t('navImport') },
    { href: '/settings', label: t('navSettings') },
  ] as const;

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-6 px-4">
          <Link href="/accounts" className="flex items-center gap-2 font-semibold">
            <Wallet className="size-5" aria-hidden />
            {t('appName')}
          </Link>
          <nav className="flex flex-1 items-center gap-4 text-sm">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="text-muted-foreground transition-colors hover:text-foreground">
                {n.label}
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
