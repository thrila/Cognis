import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/Button';
import { Texture } from './Texture';

export function Closing() {
  return (
    <section className="inset mb-3 bg-accent text-accent-ink" aria-labelledby="closing-title">
      <Texture seed={2} cell={8} className="par inset-x-0 -top-[15%] h-[130%] w-full text-black/18" />
      <div className="container-page relative grid items-end gap-8 py-20 sm:py-32 lg:grid-cols-[1.6fr_1fr]">
        <h2 id="closing-title" className="display text-display">
          Break it here first.
        </h2>
        <div>
          <p className="max-w-sm text-[17px] leading-7">Validation and paper trading cost nothing and need no venue account.</p>
          <Link to="/app/playbooks" className={buttonClass('primary', 'lg', 'mt-5 bg-accent-ink text-white hover:bg-black')}>
            Test a strategy
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
