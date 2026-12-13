import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Page({ children, className }: { readonly children: ReactNode; readonly className?: string }) {
  return <div className={cn('container-page py-12 sm:py-16', className)}>{children}</div>;
}

export function SectionHeading({
  eyebrow,
  title,
  children,
  align = 'left',
}: {
  readonly eyebrow?: string;
  readonly title: string;
  readonly children?: ReactNode;
  readonly align?: 'left' | 'center';
}) {
  return (
    <div className={cn('max-w-2xl', align === 'center' && 'mx-auto text-center')}>
      {eyebrow === undefined ? null : <p className="eyebrow">{eyebrow}</p>}
      <h2 className="mt-2 text-title font-semibold tracking-tight text-balance">{title}</h2>
      {children === undefined ? null : <div className="mt-3 text-sm leading-6 text-muted">{children}</div>}
    </div>
  );
}
