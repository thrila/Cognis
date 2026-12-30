import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from '@/components/link';
import { useApiKey } from '@/hooks/key';
import { useHere } from '@/hooks/location';
import { Wordmark } from '@/components/brand/Wordmark';
import { buttonClass } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

const LINKS = [
  { to: '/#how', label: 'How it works' },
  { to: '/venues', label: 'Venues' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/#agents', label: 'Agents' },
  { to: '/roadmap', label: 'Roadmap' },
  { to: '/paper', label: 'Paper' },
  { to: '/docs', label: 'Docs' },
] as const;

export function Header() {
  const signedIn = useApiKey() !== null;
  const location = useHere();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.path, location.hash]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="site-header sticky top-0 z-40 px-3 pt-2">
      <div className="glass mx-auto flex h-13 max-w-[1200px] items-center justify-between gap-6 rounded-button border border-border pl-5 pr-2">
        <Link to="/" className="flex shrink-0 items-center gap-2 rounded-input py-1" aria-label="Cognis home">
          <Wordmark height={34} />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {LINKS.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="rounded-button px-3 py-2 text-sm text-muted transition-colors hover:bg-surface hover:text-text"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <Link to={signedIn ? '/app/desk' : '/app/sign-in'} className={buttonClass('ghost', 'sm')}>
            {signedIn ? 'Open the app' : 'Sign in'}
          </Link>
          <Link to="/app/playbooks" className={buttonClass('primary', 'sm')}>
            Test a strategy
          </Link>
        </div>

        <button
          type="button"
          className="grid h-10 w-10 place-items-center rounded-button text-text hover:bg-surface lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X aria-hidden="true" className="h-5 w-5" /> : <Menu aria-hidden="true" className="h-5 w-5" />}
        </button>
      </div>

      {open ? (
        <div id="mobile-nav" className="mt-2 rounded-stage border border-border bg-bg px-4 pb-5 pt-2 lg:hidden">
          <nav aria-label="Mobile" className="flex flex-col">
            {LINKS.map((link) => (
              <Link key={link.to} to={link.to} className="rounded-input px-2 py-3 text-sm text-muted hover:bg-surface hover:text-text">
                {link.label}
              </Link>
            ))}
            <div className="my-2 border-t border-border" />
            <Link
              to={signedIn ? '/app/desk' : '/app/sign-in'}
              className="rounded-input px-2 py-3 text-sm text-muted hover:bg-surface hover:text-text"
            >
              {signedIn ? 'Open the app' : 'Sign in'}
            </Link>
            <Link to="/app/playbooks" className={cn(buttonClass('primary', 'md'), 'mt-3 w-full')}>
              Test a strategy
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
