import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import { SimulatedBadge } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';

export function ChartFrame({
  title,
  description,
  summary,
  chart,
  table,
  footnote,
  className,
}: {
  readonly title: string;
  readonly description: string;
  readonly summary: string;
  readonly chart: ReactNode;
  readonly table: ReactNode;
  readonly footnote?: string;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const tableId = useId();

  return (
    <figure className={cn('card overflow-hidden', className)}>
      <div className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-headline font-semibold tracking-tight text-text">{title}</h3>
            <SimulatedBadge />
          </div>
          <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted">{description}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls={tableId}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-input border border-border px-2.5 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-text"
        >
          {open ? 'Hide data' : 'Show data'}
          <ChevronDown aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
        </button>
      </div>

      <div className="p-3 sm:p-5">{chart}</div>

      <figcaption className="border-t border-border px-5 py-4 text-xs leading-5 text-muted sm:px-6">
        <p>{summary}</p>
        {footnote === undefined ? null : <p className="mt-1 text-muted">{footnote}</p>}
      </figcaption>

      {open ? (
        <div id={tableId} className="max-h-64 overflow-auto border-t border-border">
          {table}
        </div>
      ) : null}
    </figure>
  );
}
