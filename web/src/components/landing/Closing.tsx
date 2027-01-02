import { ArrowRight } from 'lucide-react';
import { Link } from '@/components/link';
import { InstallApp } from '@/components/install-app';
import { buttonClass } from '@/components/ui/Button';
import { Texture } from './Texture';

export function Closing() {
  return (
    <section className="inset mb-3 bg-accent text-accent-ink" aria-labelledby="closing-title">
      <Texture className="par -right-[8%] -top-[30%] h-[160%] text-black/10" />
      <div className="container-page relative grid items-end gap-8 py-20 sm:py-32 lg:grid-cols-[1.6fr_1fr]">
        <h2 id="closing-title" className="display text-display">
          Prove it. Then trade it.
        </h2>
        <div>
          <p className="max-w-sm text-large leading-7">Testing and running on live prices is free. No venue account, no deposit.</p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link to="/app/playbooks" className={buttonClass('primary', 'lg', 'btn-on-accent')}>
              Test a strategy
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
            <InstallApp variant="ghost" className="btn-ink" />
          </div>
        </div>
      </div>
    </section>
  );
}
