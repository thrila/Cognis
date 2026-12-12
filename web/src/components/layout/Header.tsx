import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Wordmark } from '@/components/brand/Wordmark';
import { buttonClass } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

const LINKS = [
  { to: '/#product', label: 'Product' },
  { to: '/#how', label: 'How it works' },
  { to: '/tapes', label: 'Sample tapes' },
  { to: '/docs', label: 'Docs' },
] as const;

export function Header() {
  const auth = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-border glass">
      <div className="container-page flex h-16 items-center justify-between gap-6">
        <Link to="/" className="flex shrink-0 items-center gap-2 rounded-md py-1" aria-label="Cognis home">
          <Wordmark height={24} />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {LINKS.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="rounded-full px-3 py-2 text-sm text-muted transition-colors hover:bg-surface hover:text-text"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          {auth.authenticated ? (
            <>
              <span className="max-w-[180px] truncate text-xs text-muted" title={auth.identity?.detail}>
                {auth.identity?.label ?? 'Signed in'}
              </span>
              <button type="button" onClick={() => void auth.logout()} className={buttonClass('ghost', 'sm')}>
                Sign out
              </button>
            </>
          ) : auth.configured ? (
            <button type="button" onClick={auth.login} className={buttonClass('ghost', 'sm')}>
              Sign in
            </button>
          ) : (
            <Link to="/keys" className={buttonClass('ghost', 'sm')}>
              Sign in
            </Link>
          )}
          <Link to="/keys" className={buttonClass('primary', 'sm')}>
            Connect an agent
          </Link>
        </div>

        <button
          type="button"
          className="grid h-10 w-10 place-items-center rounded-full text-text hover:bg-surface md:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X aria-hidden="true" className="h-5 w-5" /> : <Menu aria-hidden="true" className="h-5 w-5" />}
        </button>
      </div>

      {open ? (
        <div id="mobile-nav" className="border-t border-border bg-bg px-4 pb-5 pt-2 md:hidden">
          <nav aria-label="Mobile" className="flex flex-col">
            {LINKS.map((link) => (
              <Link key={link.to} to={link.to} className="rounded-md px-2 py-3 text-sm text-muted hover:bg-surface hover:text-text">
                {link.label}
              </Link>
            ))}
            <div className="my-2 border-t border-border" />
            <NavLink to="/keys" className="rounded-md px-2 py-3 text-sm text-muted hover:bg-surface hover:text-text">
              API keys
            </NavLink>
            {auth.authenticated ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void auth.logout();
                }}
                className="rounded-md px-2 py-3 text-left text-sm text-muted hover:bg-surface hover:text-text"
              >
                Sign out {auth.identity?.label ? `(${auth.identity.label})` : ''}
              </button>
            ) : auth.configured ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  auth.login();
                }}
                className="rounded-md px-2 py-3 text-left text-sm text-muted hover:bg-surface hover:text-text"
              >
                Sign in
              </button>
            ) : (
              <Link to="/keys" className="rounded-md px-2 py-3 text-sm text-muted hover:bg-surface hover:text-text">
                Sign in
              </Link>
            )}
            <Link to="/keys" className={cn(buttonClass('primary', 'md'), 'mt-3 w-full')}>
              Connect an agent
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
