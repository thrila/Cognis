import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mark, Wordmark } from '@/components/brand/Wordmark';

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'How it works', to: '/#how' },
      { label: 'Sample tapes', to: '/tapes' },
      { label: 'API keys', to: '/app/connect' },
    ],
  },
  {
    title: 'Build',
    links: [
      { label: 'MCP guide', to: '/docs' },
      { label: 'API health', to: '/api/v1/health', external: true },
      { label: 'Source', to: 'https://github.com/thrila/Cognis', external: true },
    ],
  },
  {
    title: 'Read',
    links: [
      { label: 'The guide', to: '/docs' },
      { label: 'Method', to: '/docs#how-runs-work' },
      { label: 'Shock catalogue', to: '/docs#shocks' },
    ],
  },
] as const;

export function Footer() {
  const ref = useRef<HTMLElement | null>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const update = (): void => {
      const root = document.documentElement;
      setRevealed(window.scrollY + window.innerHeight >= root.scrollHeight - 24);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (revealed) element.removeAttribute('inert');
    else element.setAttribute('inert', '');
  }, [revealed]);

  return (
    <footer ref={ref} className="site-footer border-t border-border bg-surface" aria-label="Cognis footer">
      <img
        src="/brand/cognis-mark-light.png"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 bottom-[-38%] h-[420px] w-auto opacity-[0.045]"
      />
      <div className="container-page flex h-full flex-col justify-between gap-6 py-7">
        <div className="grid gap-8 md:grid-cols-[1.2fr_2fr]">
          <div>
            <Link to="/" className="inline-flex rounded-md" aria-label="Cognis home">
              <Wordmark height={30} />
            </Link>
            <p className="mt-3 max-w-xs text-sm leading-6 text-muted">
              Replay your agent against recorded Solana markets. Inject the shocks. Keep the report.
            </p>
            <p className="mt-4 inline-flex items-center gap-2 text-xs text-muted">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
              Simulated on Solana devnet
            </p>
          </div>

          <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
            {COLUMNS.map((column) => (
              <div key={column.title}>
                <h2 className="text-xs font-medium uppercase tracking-[0.12em] text-muted">{column.title}</h2>
                <ul className="mt-3 space-y-2">
                  {column.links.map((link) =>
                    'external' in link && link.external ? (
                      <li key={link.label}>
                        <a href={link.to} target="_blank" rel="noreferrer" className="text-sm text-muted transition-colors hover:text-text">
                          {link.label}
                        </a>
                      </li>
                    ) : (
                      <li key={link.label}>
                        <Link to={link.to} className="text-sm text-muted transition-colors hover:text-text">
                          {link.label}
                        </Link>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border pt-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>© 2026 Cognis</span>
            <span>Data by CoinGecko API</span>
            <a href="https://solana.com" target="_blank" rel="noreferrer" className="hover:text-text">
              Solana devnet
            </a>
            <Link to="/privacy" className="hover:text-text">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-text">
              Terms
            </Link>
          </div>
          <p className="flex items-center gap-2">
            <Mark size={14} />
            Simulated results; no real funds.
          </p>
        </div>
      </div>
    </footer>
  );
}
