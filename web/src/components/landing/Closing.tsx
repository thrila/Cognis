import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/Button';
import { Mark } from '@/components/brand/Wordmark';

export function Closing() {
  return (
    <section className="py-16 sm:py-22" aria-labelledby="closing-title">
      <div className="container-page">
        <div className="relative overflow-hidden rounded-card border border-border bg-surface p-7 sm:p-10">
          <div className="pointer-events-none absolute inset-0 accent-wash" aria-hidden="true" />
          <img
            src="/brand/cognis-mark-light.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute -right-10 -top-16 h-[280px] w-auto opacity-[0.05]"
          />
          <div className="relative max-w-2xl">
            <Mark size={26} className="opacity-90" />
            <h2 id="closing-title" className="mt-5 text-title font-semibold tracking-tight text-balance">
              Bring your agent. We&apos;ll bring the rug.
            </h2>
            <p className="mt-3 text-sm leading-6 text-muted">
              Create a key, point your agent at the MCP endpoint, and ask it what happens when the pool it trusts loses
              its exit liquidity at tick 72.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <Link to="/app/connect" className={buttonClass('primary', 'lg')}>
                Get an API key
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
              <Link to="/tapes" className={buttonClass('secondary', 'lg')}>
                Browse sample tapes
              </Link>
            </div>
            <p className="mt-4 text-xs text-muted">Simulated results. No real funds. Devnet only.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
